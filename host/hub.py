"""Aterus hub: sessions, devices, workspace-bounded file access and terminal workers.

Importing this module starts no network service. The HTTP layer lives in
http_server.py and routes.py; aterus.py is the entry point.
"""
import base64
import collections
import errno
import fnmatch
import hashlib
import hmac
import json
import os
import re
if os.name != 'nt':
    import fcntl
else:
    import msvcrt
from pathlib import Path
import secrets
import shutil
import sqlite3
import stat
import subprocess
import sys
import threading
import time
import unicodedata

from errors import ApiError, from_os_error
import workspaces

ROOT = Path(__file__).resolve().parent
AGENTS = {
    'kiro': ('Kiro', 'kiro-cli', ['chat']),
    'claude': ('Claude Code', 'claude', []),
    'codex': ('Codex', 'codex', ['--no-alt-screen']),
    'gemini': ('Gemini', 'gemini', []),
    'opencode': ('OpenCode', 'opencode', []),
    'pi': ('Pi', 'pi', []),
}


def agent_command(agent, model='', resume='', fork=False):
    import agents
    return agents.command(agent, model, resume, fork=fork)


# Continuing a laptop session: copy (fork) Claude Code if it was used in the last day, since two
# writers lose its messages (D2-2).
FORK_SECONDS = 24 * 3600


WINDOWS_FILES_DISABLED = 'Windows project files are disabled until reparse-point-safe access is verified'
FOLDER_LIMIT = 300
FOLDER_SCAN_LIMIT = 5000
# File references from the phone: names and kinds only, inside the session folder.
REF_PAGE = 200
REF_SEARCH_FOLDERS = 300
REF_SEARCH_ENTRIES = 10000
REF_SEARCH_SECONDS = 1.5
REF_SEARCH_HITS = 50
# Names that usually hold keys or passwords are never listed, even as names.
SENSITIVE_NAMES = ('*.pem', '*.key', '*.p12', '*.pfx', '*.p8', '*.ppk', '*.jks', '*.keystore', '*.kdbx', '*.gpg',
                   '*.env', '*.tfstate', '*.tfstate.*', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*',
                   'credentials*', 'secrets.*', 'service-account*.json')
_CURSOR = re.compile(r'([0-9]{1,7})\.([0-9a-f]{32})')
# A device unused for 30 days is signed out; one in use is still signed out 90 days after
# pairing, so a lost phone cannot stay signed in forever.
# Every session as the app sees it: whether it is an attachment, and whether it is a sign-in.
# Archived sessions stay out of the main list until restored or deleted by the owner.
def context_module():
    import context
    return context


SESSION_ROWS = ("SELECT sessions.*,attachments.kind AS attachment_kind,COALESCE(session_kinds.kind,'chat') AS kind,"
                'COALESCE(session_flags.archived,0) AS archived,session_roots.root AS root FROM sessions'
                ' LEFT JOIN attachments ON sessions.id=attachments.session_id LEFT JOIN session_kinds ON sessions.id=session_kinds.session_id'
                ' LEFT JOIN session_flags ON sessions.id=session_flags.session_id'
                ' LEFT JOIN session_roots ON sessions.id=session_roots.session_id')
# Sessions with a process or view behind them; every other state is finished.
ACTIVE_STATES = ('running', 'viewing', 'stopping')
SESSION_PAGE = 20
# Push to iPhone: at most one alert per session every 2 minutes and 20 per device per hour;
# 3 test alerts per device per hour. Alerts not delivered within an hour are dropped.
PUSH_SESSION_GAP = 120
PUSH_DEVICE_HOURLY = 20
PUSH_TESTS_HOURLY = 3
PUSH_TTL = 3600
PUSH_GENERIC = ('Aterus', 'A session needs you.')
DEVICE_IDLE_LIMIT = 30 * 86400
DEVICE_LIFETIME = 90 * 86400
# Keys that are not text: arrow keys and other escape sequences sent by a terminal.
_INPUT_KEYS = re.compile(r'\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|.)?')


def folder_parts(relative):
    """Split a workspace-relative folder path; refuse anything but plain visible names."""
    if not isinstance(relative, str) or len(relative) > 1024 or '\0' in relative or '\\' in relative:
        raise ValueError('Choose a folder inside the workspace')
    if relative == '':
        return ()
    parts = relative.split('/')
    if len(parts) > 32 or any(not part or part in ('.', '..') or part.startswith(('.', '~')) or part == 'node_modules'
                              for part in parts):
        raise ValueError('Choose a visible folder inside the workspace')
    return tuple(parts)


def _listable(path):
    """True if the folder picker could open this relative path, and its name cannot pose as another."""
    try:
        folder_parts(path)
    except ValueError:
        return False
    # Control characters (C0 and C1), line and paragraph separators, and format marks such as
    # direction overrides could make a name pose as another or break a line.
    return not any(unicodedata.category(c) in ('Cc', 'Cf', 'Zl', 'Zp') for c in path)


def _referable(parts, name):
    """True if a name may be shown as a file reference: listable, short, and not key-like."""
    try:
        size = len(name.encode('utf-8'))
    except UnicodeEncodeError:
        return False
    folded = name.casefold()
    return (size <= 255 and _listable('/'.join((*parts, name)))
            and not any(fnmatch.fnmatchcase(folded, pattern) for pattern in SENSITIVE_NAMES))


def _ref_entries(directory, parts, limit):
    """(entries, truncated, scanned): real folders and regular files of an open folder, sorted folders
    first. Links, devices, pipes and filtered names are left out."""
    found, scanned, truncated = [], 0, False
    with os.scandir(directory) as entries:
        for entry in entries:
            scanned += 1
            if scanned > limit:
                truncated = True
                break
            name = entry.name
            if not _referable(parts, name):
                continue
            if entry.is_dir(follow_symlinks=False):
                found.append((name, 'dir'))
            elif entry.is_file(follow_symlinks=False):
                found.append((name, 'file'))
    found.sort(key=lambda item: (item[1] != 'dir', item[0].casefold(), item[0]))
    return found, truncated, scanned


def _is_link(name, directory):
    try:
        return stat.S_ISLNK(os.stat(name, dir_fd=directory, follow_symlinks=False).st_mode)
    except OSError:
        return False


def project_file(workspace, relative):
    path = Path(relative)
    if path.is_absolute() or any(p.startswith('.') or p == 'node_modules' for p in path.parts):
        raise ValueError('Hidden and dependency files are excluded')
    root = Path(workspace).resolve()
    target = (root / path).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        raise ValueError('File is outside this workspace')
    # Reject symlinks, including symlinks inside an otherwise allowed directory.
    current = root
    for part in path.parts:
        current = current / part
        if current.is_symlink():
            raise ValueError('Symlinks are excluded')
    if not target.is_file():
        raise ValueError('File not found')
    return target


def open_project_file(workspace, relative):
    # Validate names first, then walk pinned directory descriptors without following
    # links. Validation alone would race an agent changing a file into a symlink.
    project_file(workspace, relative)
    if os.name == 'nt':
        raise ValueError('File downloads/previews on Windows are not enabled until reparse-point-safe access is verified')
    parts = Path(relative).parts
    directory = os.open(Path(workspace).resolve(), os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    return _open_regular_file(directory, parts)


def _open_regular_file(directory, parts):
    try:
        for part in parts[:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            os.close(directory)
            directory = child
        descriptor = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        if not stat.S_ISREG(os.fstat(descriptor).st_mode):
            os.close(descriptor)
            raise ApiError('Only regular files are supported.', 'NOT_A_FILE')
        return os.fdopen(descriptor, 'rb')
    finally:
        os.close(directory)


class Hub:
    def __init__(self, data, workspace, external_terminal_view=False):
        self.data = Path(data)
        self.data.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.data, 0o700)
        self.instance_lock = open(self.data / 'service.lock', 'a+')
        try:
            if os.name == 'nt':
                self.instance_lock.seek(0)
                if self.instance_lock.read(1) == '':
                    self.instance_lock.write('0'); self.instance_lock.flush()
                self.instance_lock.seek(0)
                msvcrt.locking(self.instance_lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                fcntl.flock(self.instance_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            self.instance_lock.close()
            if error.errno in (errno.EACCES, errno.EAGAIN):
                raise ValueError('Another Aterus service is using this data directory')
            raise
        # The folder Aterus started with: the default workspace, always on the list.
        self.workspace = str(Path(workspace).resolve())
        self.lock = threading.RLock()
        # The database holds the hash of every device's sign-in cookie and, since pairing began
        # agreeing a sealed channel, this computer's private key for each paired phone. The data
        # folder is 0700, but a file carries its own answer to "who may read this" wherever it
        # goes, and sqlite3 creates one under the process umask — commonly 0644. So the file is
        # made here, own-account-only, before sqlite ever opens it. SQLite copies the main
        # file's permissions onto the journal it writes beside it, which holds the same rows
        # mid-transaction, so narrowing this one narrows that too.
        database = self.data / 'aterus.db'
        if not database.exists():
            flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0)
            try:
                os.close(os.open(database, flags, 0o600))
            except FileExistsError:
                pass
        self.own_only(database)
        self.db = sqlite3.connect(database, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        # Deleting a row normally leaves its bytes in a free page until something happens to
        # write over them. For rows holding a revoked phone's key that is a deletion in name
        # only, so deleted content is zeroed instead.
        self.db.execute('PRAGMA secure_delete=ON')
        self.db.executescript('''
        CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, agent TEXT, title TEXT,
          cwd TEXT, created REAL, state TEXT, exit_code INTEGER, model TEXT, native_id TEXT);
        CREATE TABLE IF NOT EXISTS attachments(session_id TEXT PRIMARY KEY, kind TEXT, reference TEXT);
        CREATE TABLE IF NOT EXISTS session_kinds(session_id TEXT PRIMARY KEY, kind TEXT);
        CREATE TABLE IF NOT EXISTS session_flags(session_id TEXT PRIMARY KEY, archived INTEGER);
        CREATE TABLE IF NOT EXISTS session_resume(session_id TEXT PRIMARY KEY, mode TEXT);
        CREATE TABLE IF NOT EXISTS session_roots(session_id TEXT PRIMARY KEY, root TEXT);
        CREATE TABLE IF NOT EXISTS devices(hash TEXT PRIMARY KEY, name TEXT, owner INTEGER, seen REAL, created REAL);
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE IF NOT EXISTS push_subscriptions(device TEXT PRIMARY KEY, endpoint TEXT UNIQUE, p256dh TEXT,
          auth TEXT, origin TEXT, created REAL, show_text INTEGER DEFAULT 0, quiet_start INTEGER,
          quiet_end INTEGER, tz INTEGER DEFAULT 0);
        ''')
        self._migrate_devices()
        # The folders agents may use; sessions from before Phase 16 belong to the default one.
        self.workspaces = workspaces.Workspaces(self.db, self.workspace, home=Path.home(), data=self.data, lock=self.lock)
        self.db.execute("UPDATE sessions SET state='interrupted' WHERE state IN ('running','stopping')")
        self.db.execute("UPDATE sessions SET state='detached' WHERE state='viewing'")
        self.db.commit()
        from terminal_view import TerminalView
        self.terminal_view = TerminalView(enabled=external_terminal_view)
        self.external_sources = {}
        self.external_records = {}
        self.live = {}
        self.collectors = set()
        # The last lines typed into each session, as (log offset, text), so an echo of them is never
        # read as the agent's own words; `typing` holds the line still being typed key by key.
        # Memory only: never written to disk or logs.
        self.typed = {}
        self.typing = {}
        # The problem code each session had when it ended in this process (typed lines are freed then).
        self.ended_problems = {}
        self.last_input = {}  # log size when input last arrived, per running session (memory only)
        self.login_sessions = set()  # sign-in sessions: their talk of signing in is not a problem
        # Names this host process (public, not a secret): a new value tells clients it restarted.
        self.instance = secrets.token_hex(8)
        # Signs + File page cursors so a client cannot ask for an offset it was not given.
        self.ref_key = secrets.token_bytes(32)
        # Question signals: sessions started with them on, and the open question of each
        # (one episode from the signal until input arrives). Memory only.
        self.signal_sessions = {}
        self.asking = {}
        self.episodes = collections.Counter()
        # Push to iPhone. push_sender and push_async are replaced in tests; current_origins is set
        # by the server, so alerts go only to addresses it still answers on. Memory only.
        self.push_sender = None
        self.push_async = True
        self.current_origins = None
        self.push_topic_key = secrets.token_bytes(32)
        self.push_key = None
        self.push_episode_sent = {}
        self.push_session_sent = {}
        self.push_device_sent = collections.defaultdict(collections.deque)
        self.push_tests = collections.defaultdict(collections.deque)
        # Runs a deferred check (seconds, callback); replaced in tests.
        self.push_timer = lambda seconds, callback: threading.Timer(seconds, callback).start()
        # Portable context: saved documents (data folder, 0600), drafts being previewed (memory
        # only, an hour at most), and sessions started with one, until they say CONTEXT LOADED.
        import context
        self.contexts = context.Store(self.data / 'contexts', self.db)
        self.context_drafts = {}
        self.context_watch = {}
        self._clear_signal_files()
        # Live output streams wait here; collectors and state changes wake them.
        self.output_signal = threading.Condition()
        self.closing = False
        self.activity = {}
        self.status_cache = (0, [dict(id=key, name=value[0], installed=bool(shutil.which(value[1])), executable=value[1], auth='unknown', readiness='unverified') for key, value in AGENTS.items()])
        self.status_refreshing = False
        self.bootstrap = secrets.token_urlsafe(32)
        self.pairings = {}
        self.attempts = collections.deque()
        from pairing import PairingGate
        self.pair_gate = PairingGate(self.issue_device, self.pairings)
        self.connection = None

    def _migrate_devices(self):
        """Additive only: older databases gain devices.created, and existing rows keep NULL."""
        columns = {row[1] for row in self.db.execute('PRAGMA table_info(devices)')}
        if 'created' not in columns:
            # Devices already present were paired before this moment; remember it once, and before
            # the column exists, so a crash in between cannot lose the date.
            self.db.execute("INSERT OR IGNORE INTO settings(key, value) VALUES('devices_created_since', ?)", (repr(time.time()),))
            self.db.commit()
            self.db.execute('ALTER TABLE devices ADD COLUMN created REAL')
            self.db.commit()
        if 'renewed' not in columns:
            # When the sign-in cookie was last sent again; NULL means never since pairing.
            self.db.execute('ALTER TABLE devices ADD COLUMN renewed REAL')
            self.db.commit()
        # The sealed channel, agreed at pairing. NULL on every device paired before it existed,
        # and on the owner's own computer, which does not go through a relay to reach itself.
        for column in ('room', 'secret', 'peer'):
            if column not in columns:
                self.db.execute('ALTER TABLE devices ADD COLUMN %s TEXT' % column)
                self.db.commit()

    @staticmethod
    def own_only(path):
        """Narrow a file to this account. A database from an older version was created under the
        umask, so this is not only for new ones. Windows decides access by other means and its
        chmod does not express this, so a failure there is not an error here."""
        try:
            os.chmod(path, 0o600)
        except OSError:
            if os.name != 'nt':
                raise

    def setting(self, key):
        rows = self.rows('SELECT value FROM settings WHERE key=?', (key,))
        return rows[0]['value'] if rows else None

    def onboarded(self):
        return self.setting('onboarded') == '1'

    def set_onboarded(self, done):
        # A plain flag: '1' once first-run setup is done, '0' to show it again.
        self.execute("INSERT OR REPLACE INTO settings(key, value) VALUES('onboarded', ?)", ('1' if done else '0',))
        return self.onboarded()

    def list_devices(self, current_hash):
        since = self.setting('devices_created_since')
        since = float(since) if since else None
        return [dict(row, current=row['hash'] == current_hash, paired_before=since if row['created'] is None else None)
                for row in self.rows('SELECT hash, name, owner, seen, created FROM devices ORDER BY owner DESC, created, name')]

    def rename_device(self, digest, name):
        from pairing import valid_device_name
        clean = valid_device_name(name)
        if clean is None:
            raise ApiError('Use 1 to 40 characters, without control or formatting characters.', 'DEVICE_NAME_INVALID')
        if not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest):
            raise ApiError('That device is no longer paired.', 'DEVICE_NOT_FOUND')
        with self.lock:
            changed = self.db.execute('UPDATE devices SET name=? WHERE hash=?', (clean, digest)).rowcount
            self.db.commit()
        if not changed:
            raise ApiError('That device is no longer paired.', 'DEVICE_NOT_FOUND')
        return clean

    def rows(self, query, args=()):
        with self.lock:
            return [dict(row) for row in self.db.execute(query, args)]

    def execute(self, query, args=()):
        with self.lock:
            self.db.execute(query, args)
            self.db.commit()

    def device(self, token, touch=True):
        """The signed-in device for a token, or None. touch=False checks without counting as activity."""
        digest = hashlib.sha256(token.encode()).hexdigest()
        rows = self.rows('SELECT * FROM devices WHERE hash=?', (digest,))
        now = time.time()
        if not rows or now - rows[0]['seen'] > DEVICE_IDLE_LIMIT or now - self.paired_at(rows[0]) > DEVICE_LIFETIME:
            return None
        if touch:
            self.execute('UPDATE devices SET seen=? WHERE hash=?', (now, digest))
        return rows[0]

    def paired_at(self, row):
        """When a device was paired. Rows older than the created column use the recorded start."""
        if row.get('created') is not None:
            return row['created']
        since = self.setting('devices_created_since')
        return float(since) if since else row['seen']

    def renewal(self, row):
        """Seconds the sign-in cookie should live if it is due to be sent again (once a day
        at most), else None. Never past DEVICE_LIFETIME from pairing; the server-side idle
        limit and revoke still decide whether the cookie is accepted."""
        now = time.time()
        last = row.get('renewed') or self.paired_at(row)
        if now - last < 86400:
            return None
        remaining = int(self.paired_at(row) + DEVICE_LIFETIME - now)
        if remaining <= 0:
            return None
        with self.lock:
            # Due-check in the UPDATE itself, so overlapping requests renew once; a revoked or
            # signed-out device has no row and is never renewed.
            changed = self.db.execute('UPDATE devices SET renewed=? WHERE hash=? AND (renewed IS NULL OR renewed <= ?)',
                                      (now, row['hash'], now - 86400)).rowcount
            self.db.commit()
        return min(DEVICE_IDLE_LIMIT, remaining) if changed else None

    def rotate_bootstrap(self):
        """Issue a fresh one-use owner token; any unused earlier token stops working."""
        with self.lock:
            self.bootstrap = secrets.token_urlsafe(32)
            return self.bootstrap

    def issue_device(self, name, owner=False, channel=None):
        """A device row, and with it the sealed channel agreed while pairing, if there is one.

        `channel` is (room, secret, peer): the room the two will meet in, this computer's private
        key for that one phone, and the phone's public key. One pairing, one key pair, so pairing
        a phone again rotates the keys without anyone having to ask for it.
        """
        token = secrets.token_urlsafe(32)
        now = time.time()
        room, secret, peer = channel or (None, None, None)
        self.execute('INSERT INTO devices(hash, name, owner, seen, created, room, secret, peer) VALUES(?,?,?,?,?,?,?,?)',
                     (hashlib.sha256(token.encode()).hexdigest(), name[:80], int(owner), now, now, room, secret, peer))
        return token

    def session(self, sid):
        rows = self.rows(SESSION_ROWS + ' WHERE sessions.id=?', (sid,))
        if not rows:
            raise ValueError('Session not found')
        if not self.session_allowed(rows[0]):
            raise ValueError('Session is outside the current workspace')
        return rows[0]

    def session_root(self, session):
        """The workspace a session belongs to (sessions from before Phase 16: the default one)."""
        return session.get('root') or self.workspace

    def session_allowed(self, session):
        """Whether the session's workspace is still on the list and its folder inside it."""
        try:
            root = self.session_root(session)
            if not self.workspaces.allowed(root):
                return False
            Path(session['cwd']).resolve().relative_to(root)
            return True
        except (OSError, RuntimeError, TypeError, ValueError):
            return False

    def session_place(self, session):
        """(workspace id, workspace name, folder relative to it) for showing a session without
        its path; None when its workspace is no longer listed."""
        root = self.session_root(session)
        try:
            folder = Path(session.get('cwd')).resolve().relative_to(root).as_posix()
        except (OSError, RuntimeError, TypeError, ValueError):
            return None
        entry = self.workspaces.by_path(root)
        return (entry['id'], entry['name'], '' if folder == '.' else folder) if entry else None

    def _allowed_folders(self):
        """session_allowed for one listing: each distinct folder is resolved once per call."""
        known = {}

        def allowed(row):
            key = (row['cwd'], row.get('root'))
            if key not in known:
                known[key] = self.session_allowed(row)
            return known[key]
        return allowed

    def session_page(self, archived=False, before=None, limit=SESSION_PAGE):
        """Finished sessions in this workspace, newest first, after the cursor `before`
        ((created, id) of the last row already shown): (up to `limit` rows, whether there are more)."""
        query = SESSION_ROWS + ' WHERE sessions.state NOT IN (?,?,?) AND COALESCE(session_flags.archived,0)=?'
        args = [*ACTIVE_STATES, int(bool(archived))]
        if before is not None:
            created, sid = before
            query += ' AND (sessions.created<? OR (sessions.created=? AND sessions.id<?))'
            args += [created, created, sid]
        allowed = self._allowed_folders()
        found = []
        for row in self.rows(query + ' ORDER BY sessions.created DESC, sessions.id DESC', args):
            if allowed(row):
                found.append(row)
                if len(found) > limit:
                    break
        return found[:limit], len(found) > limit

    def active_sessions(self):
        allowed = self._allowed_folders()
        return [row for row in self.rows(SESSION_ROWS + ' WHERE sessions.state IN (?,?,?) ORDER BY sessions.created DESC', ACTIVE_STATES)
                if allowed(row)]

    def archived_count(self):
        rows = self.rows('SELECT sessions.cwd AS cwd, session_roots.root AS root, COUNT(*) AS count FROM sessions'
                         ' JOIN session_flags ON sessions.id=session_flags.session_id'
                         ' LEFT JOIN session_roots ON sessions.id=session_roots.session_id'
                         ' WHERE session_flags.archived=1 GROUP BY sessions.cwd, session_roots.root')
        return sum(row['count'] for row in rows if self.session_allowed(row))

    def _finished(self, sid):
        """The session, if it has ended; call with the lock held."""
        session = self.session(sid)
        if sid in self.live or session['state'] in ACTIVE_STATES:
            raise ApiError('End the session first.', 'SESSION_ACTIVE')
        return session

    def rename(self, sid, title):
        with self.lock:
            self.session(sid)
            self.execute('UPDATE sessions SET title=? WHERE id=?', (title, sid))

    def archive(self, sid, archived=True):
        with self.lock:
            if archived:
                self._finished(sid)
                self.execute('INSERT OR REPLACE INTO session_flags(session_id, archived) VALUES(?,1)', (sid,))
            else:
                self.session(sid)
                self.execute('DELETE FROM session_flags WHERE session_id=?', (sid,))

    def delete_session(self, sid):
        """Forget an archived, ended session and remove its stored output. Project files are
        never touched: only rows in Aterus's database and its own log in the data folder."""
        with self.lock:
            session = self._finished(sid)
            if not session['archived']:
                raise ApiError('Archive the session before deleting it.', 'NOT_ARCHIVED')
            # The saved output goes first: if it cannot be removed, the session stays listed.
            try:
                os.unlink(self.data / (sid + '.log'))
            except FileNotFoundError:
                pass
            except OSError as error:
                raise from_os_error(error) from None
            self.contexts.forget_session(sid)
            for table, column in (('sessions', 'id'), ('attachments', 'session_id'), ('session_kinds', 'session_id'),
                                  ('session_flags', 'session_id'), ('session_roots', 'session_id')):
                self.db.execute('DELETE FROM %s WHERE %s=?' % (table, column), (sid,))
            self.db.commit()
            self.ended_problems.pop(sid, None)
            self.external_records.pop(sid, None)
            self.context_watch.pop(sid, None)

    def project_directory(self, session):
        if not self.session_allowed(session):
            raise ValueError('Session is outside the current workspace')
        if os.name == 'nt':
            raise ValueError(WINDOWS_FILES_DISABLED)
        root = self.session_root(session)
        # The stored path, not resolved: a link swapped in later is met by the no-follow walk.
        parts = Path(session['cwd']).relative_to(root).parts
        if any(part == '..' for part in parts):
            raise ValueError('Session is outside the current workspace')
        directory = self.workspaces.descriptor(root)
        try:
            for part in parts:
                child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
                os.close(directory)
                directory = child
            return directory
        except Exception:
            os.close(directory)
            raise

    def _session_folder(self, session):
        """An open descriptor for the session's folder, or WORKSPACE_MISSING if it is gone."""
        try:
            return self.project_directory(session)
        except (FileNotFoundError, NotADirectoryError):
            raise ApiError('That folder no longer exists on this computer.', 'WORKSPACE_MISSING') from None

    @staticmethod
    def _descend(directory, parts):
        """Open parts below an open folder without following links; closes directory."""
        try:
            for part in parts:
                try:
                    child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
                except OSError as error:
                    if error.errno in (errno.ENOTDIR, errno.ELOOP) and _is_link(part, directory):
                        raise ApiError('Links are not followed.', 'FILE_FORBIDDEN') from None
                    raise
                os.close(directory)
                directory = child
            return directory
        except Exception:
            os.close(directory)
            raise

    def ref_cursor(self, sid, path, offset):
        mac = hmac.new(self.ref_key, ('%s\0%s\0%d' % (sid, path, offset)).encode(), hashlib.sha256)
        return '%d.%s' % (offset, mac.hexdigest()[:32])

    def ref_offset(self, sid, path, cursor):
        """The offset a cursor from ref_cursor stands for; anything else is INVALID_CURSOR."""
        if not cursor:
            return 0
        match = _CURSOR.fullmatch(str(cursor))
        if not match or not hmac.compare_digest(self.ref_cursor(sid, path, int(match[1])), match[0]):
            raise ApiError('That page is no longer available. Open the folder again.', 'INVALID_CURSOR')
        return int(match[1])

    def list_refs(self, session, relative, offset=0):
        """One page of a folder inside the session folder, for the + File picker: names,
        relative paths and dir/file only. Never sizes, dates or contents."""
        if os.name == 'nt':
            raise ValueError(WINDOWS_FILES_DISABLED)
        parts = folder_parts(relative)
        directory = self._descend(self._session_folder(session), parts)
        try:
            found, truncated, _ = _ref_entries(directory, parts, FOLDER_SCAN_LIMIT)
        finally:
            os.close(directory)
        path = '/'.join(parts)
        page = found[offset:offset + REF_PAGE]
        more = offset + REF_PAGE < len(found)
        return {
            'path': path,
            'parent': '/'.join(parts[:-1]) if parts else None,
            'entries': [{'name': name, 'path': path + '/' + name if path else name, 'kind': kind} for name, kind in page],
            'next': self.ref_cursor(session['id'], path, offset + REF_PAGE) if more else None,
            'truncated': truncated,
        }

    def search_refs(self, session, text):
        """Relative paths inside the session folder whose name contains text (case ignored; the
        whole path when text has a /), found by a bounded breadth-first walk. partial is true when
        a limit stopped it early."""
        if os.name == 'nt':
            raise ValueError(WINDOWS_FILES_DISABLED)
        needle = text.casefold()
        whole = '/' in needle
        deadline = time.monotonic() + REF_SEARCH_SECONDS
        matches, partial, scanned, visited = [], False, 0, 0
        queue = collections.deque([()])
        root = self._session_folder(session)
        try:
            while queue:
                if visited >= REF_SEARCH_FOLDERS or time.monotonic() >= deadline:
                    partial = True
                    break
                parts = queue.popleft()
                visited += 1
                try:
                    directory = self._descend(os.dup(root), parts)
                except (OSError, ApiError):
                    continue  # Changed or became a link since it was listed: skip it.
                try:
                    found, cut, seen = _ref_entries(directory, parts, REF_SEARCH_ENTRIES - scanned)
                finally:
                    os.close(directory)
                scanned += seen
                partial = partial or cut
                for name, kind in found:
                    path = '/'.join((*parts, name))
                    if needle in (path if whole else name).casefold():
                        if len(matches) == REF_SEARCH_HITS:
                            partial = True
                            queue.clear()
                            break
                        matches.append({'path': path, 'kind': kind})
                    if kind == 'dir':
                        queue.append((*parts, name))
                if cut:
                    break
        finally:
            os.close(root)
        return {'matches': matches, 'partial': partial}

    def changed_files(self, session, since):
        """Relative paths of visible files in the session folder changed since `since`, oldest
        change first: names only, by the same bounded walk as file references."""
        if os.name == 'nt':
            return []
        found, scanned, visited = [], 0, 0
        deadline = time.monotonic() + REF_SEARCH_SECONDS
        queue = collections.deque([()])
        root = self._session_folder(session)
        try:
            while queue and visited < REF_SEARCH_FOLDERS and time.monotonic() < deadline and scanned < REF_SEARCH_ENTRIES:
                parts = queue.popleft()
                visited += 1
                try:
                    directory = self._descend(os.dup(root), parts)
                except (OSError, ApiError):
                    continue
                try:
                    entries, _, seen = _ref_entries(directory, parts, REF_SEARCH_ENTRIES - scanned)
                    scanned += seen
                    for name, kind in entries:
                        if kind == 'dir':
                            if name != context_module().FOLDER:
                                queue.append((*parts, name))
                            continue
                        try:
                            changed = os.stat(name, dir_fd=directory, follow_symlinks=False).st_mtime
                        except OSError:
                            continue
                        if changed >= since:
                            found.append((changed, '/'.join((*parts, name))))
                finally:
                    os.close(directory)
        finally:
            os.close(root)
        found.sort()
        return [path for _, path in found[-context_module().MAX_ITEMS:]]

    def _session_tail(self, sid, size=16384):
        """The end of the session's output, starting at a line (a cut line could be part of a secret)."""
        try:
            with open(self.data / (sid + '.log'), 'rb') as stream:
                start = max(0, os.fstat(stream.fileno()).st_size - size)
                stream.seek(start)
                data = stream.read(size)
        except OSError:
            return b''
        return data[data.find(b'\n') + 1:] if start and b'\n' in data else data

    def _context_draft(self, draft):
        now = time.monotonic()
        for key in [key for key, item in self.context_drafts.items() if now - item['made'] > 3600]:
            self.context_drafts.pop(key, None)
        item = self.context_drafts.get(draft) if isinstance(draft, str) else None
        if not item:
            raise ApiError('That context draft has expired. Build it again.', 'CONTEXT_NOT_FOUND')
        self.session(item['sid'])
        return item

    def context_draft(self, sid, sections, budget):
        """Build a context from Aterus's own record of the session, held for an hour to
        preview, edit and save. Nothing is written yet."""
        context = context_module()
        if not isinstance(sections, list) or not all(isinstance(name, str) for name in sections):
            raise ValueError('Choose the sections to include')
        with self.lock:
            session = self.session(sid)
            typed = [text for _, text in self.typed.get(sid, ())]
            versions = {agent['id']: agent.get('version') or '' for agent in self.status_cache[1]}
        folder = str(Path(session['cwd']))
        relative = Path(session['cwd']).resolve().relative_to(self.session_root(session)).as_posix()
        source = {'agent': session['agent'], 'agent_version': versions.get(session['agent'], ''),
                  'model': session.get('model') or '', 'session_title': session['title'],
                  'folder': '' if relative == '.' else relative.rsplit('/', 1)[-1],
                  'started': session['created'], 'ended': None}
        try:
            files = self.changed_files(session, session['created'])
        except ApiError:
            files = []
        doc = context.build(source, self._session_tail(sid), typed, files, folder, os.path.expanduser('~'),
                            sections, budget, now=time.time())
        draft = secrets.token_hex(8)
        with self.lock:
            self._context_draft_room(sid)
            self.context_drafts[draft] = {'sid': sid, 'doc': doc, 'made': time.monotonic(), 'sections': list(sections)}
        return {'draft': draft, 'context': doc, 'ask_prompt': context.ask_prompt(draft)}

    def _context_draft_room(self, sid):
        """At most 3 drafts per session and 20 in all; the oldest of this session goes first."""
        mine = [key for key, item in self.context_drafts.items() if item['sid'] == sid]
        while len(mine) >= 3 or len(self.context_drafts) >= 20:
            pool = mine or list(self.context_drafts)
            oldest = min(pool, key=lambda key: self.context_drafts[key]['made'])
            self.context_drafts.pop(oldest)
            if oldest in mine:
                mine.remove(oldest)

    def context_merge(self, draft):
        """Add what the agent wrote to aterus-context/<draft>.json (its reasoning sections only)."""
        context = context_module()
        with self.lock:
            item = self._context_draft(draft)
            session = self.session(item['sid'])
        folder = self._session_folder(session)
        try:
            written = context.read_agent_file(folder, draft, remove=True)
        finally:
            os.close(folder)
        merged = context.merge(item['doc'], written, str(Path(session['cwd'])), os.path.expanduser('~'), item['sections'])
        with self.lock:
            item['doc'] = merged
        return {'draft': draft, 'context': merged}

    def context_save(self, draft, goal=None, next_steps=None):
        """Save the draft, with the goal and next steps as the person edited them."""
        context = context_module()
        with self.lock:
            item = self._context_draft(draft)
            session = self.session(item['sid'])
            doc = json.loads(json.dumps(item['doc']))
        edits = {}
        if goal is not None:
            edits['goal'] = context.validate({'schema': context.SCHEMA, 'version': context.VERSION, 'goal': goal})['goal']
        if next_steps is not None:
            edits['next_steps'] = context.validate({'schema': context.SCHEMA, 'version': context.VERSION,
                                                    'next_steps': next_steps})['next_steps']
        if edits:
            redacted, kinds = context.redact_document(edits, str(Path(session['cwd'])), os.path.expanduser('~'))
            doc.update(redacted)
            context._stamp(doc, kinds)
            doc = context.fit(doc, doc['budget']['limit'] or context.BUDGETS[1])
        with self.lock:
            try:
                saved = self.contexts.save(item['sid'], doc)
            except OSError as error:
                raise from_os_error(error) from None
            self.context_drafts.pop(draft, None)
        return {**saved, 'context': doc}

    def context_document(self, cid):
        """(session id, the saved document) for a saved context in this workspace."""
        context = context_module()
        with self.lock:
            sid = self.contexts.session_of(cid)
            self.session(sid)
            return sid, context.validate(context.parse(self.contexts.read(cid)))

    def context_handoff(self, cid, inline):
        """For a handoff with a saved context: (source session, workspace path or None, whether
        a .gitignore line could be suggested, the document)."""
        context = context_module()
        sid, doc = self.context_document(cid)
        source = self.session(sid)
        if inline:
            return source, None, False, doc
        folder = self._session_folder(source)
        try:
            written = context.write_workspace_copy(folder, doc, time.time())
        except OSError as error:
            raise from_os_error(error) from None
        finally:
            os.close(folder)
        return source, written['path'], written['gitignore_hint'], doc

    def drop_workspace_copy(self, source, path):
        folder = self._session_folder(source)
        try:
            context_module().remove_workspace_copy(folder, path)
        except ApiError:
            pass
        finally:
            os.close(folder)

    def watch_context(self, sid):
        with self.lock:
            self.context_watch[sid] = {'since': time.monotonic(), 'sent': False, 'loaded': False, 'carry': b''}

    def context_output(self, sid, data):
        """Called by the collector: look for the agent's CONTEXT LOADED answer."""
        record = self.context_watch.get(sid)
        if not record or record['loaded']:
            return
        window = record['carry'] + data
        if context_module().loaded_marker(window):
            record['loaded'] = True
        record['carry'] = window[-256:]

    def context_status(self, sid):
        """'loaded', 'waiting' (up to 3 minutes) or 'unconfirmed' for a session started with a
        context; None for any other."""
        record = self.context_watch.get(sid)
        if not record:
            return None
        if record['loaded']:
            return 'loaded'
        # The 3 minutes start when something is first typed (the prompt is only prepared).
        return 'waiting' if not record['sent'] or time.monotonic() - record['since'] < 180 else 'unconfirmed'

    def list_folders(self, relative, workspace_id=''):
        """Visible, real sub-folders of a workspace folder, for the New session folder picker.

        Walks pinned descriptors from the workspace with O_NOFOLLOW, like file access, and
        returns relative paths only. Hidden folders, node_modules, links and names that are
        not valid UTF-8 are left out.
        """
        if os.name == 'nt':
            raise ValueError(WINDOWS_FILES_DISABLED)
        parts = folder_parts(relative)
        root = self.workspaces.get(workspace_id)['path'] if workspace_id else self.workspace
        directory = self.workspaces.descriptor(root)
        try:
            for part in parts:
                try:
                    child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
                except OSError as error:
                    # The open already refused; this no-follow stat only picks the message.
                    if error.errno in (errno.ENOTDIR, errno.ELOOP) and _is_link(part, directory):
                        raise ApiError('Links are not followed.', 'FILE_FORBIDDEN') from None
                    raise
                os.close(directory)
                directory = child
            found, scanned, truncated = [], 0, False
            with os.scandir(directory) as entries:
                for entry in entries:
                    scanned += 1
                    if scanned > FOLDER_SCAN_LIMIT:
                        truncated = True
                        break
                    name = entry.name
                    try:
                        name.encode('utf-8')
                    except UnicodeEncodeError:
                        continue
                    if not _listable('/'.join((*parts, name))):
                        continue
                    if entry.is_dir(follow_symlinks=False):
                        found.append(name)
        finally:
            os.close(directory)
        found.sort(key=lambda name: (name.casefold(), name))
        if len(found) > FOLDER_LIMIT:
            found, truncated = found[:FOLDER_LIMIT], True
        path = '/'.join(parts)
        return {
            'path': path,
            'parent': '/'.join(parts[:-1]) if parts else None,
            'folders': [{'name': name, 'path': path + '/' + name if path else name} for name in found],
            'truncated': truncated,
        }

    def open_file(self, session, relative):
        path = Path(relative)
        if path.is_absolute() or any(part.startswith('.') or part == 'node_modules' for part in path.parts):
            raise ValueError('Hidden and dependency files are excluded')
        if not path.parts:
            raise ValueError('File not found')
        return _open_regular_file(self.project_directory(session), path.parts)

    def plan_start(self, request, owner=True):
        """The slow part of continuing an earlier session (reading the agent's store, looking
        for its process), done before the hub lock is taken: a plan for start(), or None."""
        native = str(request.get('resume', ''))[:200]
        if not native or request.get('kind', 'chat') != 'chat':
            return None
        _, cwd = self.locate(request, owner=owner)
        return self.resume_plan(request.get('agent', ''), str(cwd), native, request.get('mode', 'continue'),
                                str(request.get('model', ''))[:200], check_open=False)

    def start(self, request, *, launch=None, environment=None, plan=None, root=None, owner=True):
        if len(self.live) >= 12:
            raise ApiError('Twelve sessions are running, the most Aterus allows. End one to start another.', 'SESSION_LIMIT')
        agent = request.get('agent', '')
        model = str(request.get('model', ''))[:200]
        kind = request.get('kind', 'chat')
        # A sign-in session continues nothing, so it never holds an earlier session's id.
        native = str(request.get('resume', ''))[:200] if kind == 'chat' else ''
        mode = request.get('mode', 'continue')
        argv = launch if launch is not None or native else agent_command(agent, model, native)
        if kind == 'login':
            import agents
            argv = agents.login_command(agent)
        elif kind != 'chat':
            raise ValueError('Unknown session type')
        root, cwd = self.locate(request, root, owner=owner)
        resume_mode = None
        if native:
            resume_mode, planned = plan or self.resume_plan(agent, str(cwd), native, mode, model, check_open=False)
            if resume_mode == 'continue':
                self._refuse_open(agent, native)
            argv = argv if launch is not None else planned
        title = str(request.get('title') or AGENTS[agent][0] + (' sign-in' if kind == 'login' else ' session'))[:120]
        sid = secrets.token_hex(12)
        with self.lock:
            # One commit, so no reader sees the session without its workspace.
            self.db.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                            (sid, agent, title, str(cwd), time.time(), 'running', None, model, native))
            self.db.execute('INSERT INTO session_roots VALUES(?,?)', (sid, str(root)))
            self.db.commit()
        if kind == 'chat' and launch is None:
            argv, extra = self.signal_launch(sid, agent, argv)
            environment = {**(environment or {}), **extra}
        if kind == 'login':
            # Only sign-in sessions are marked; every other session (and every older one) is 'chat'.
            self.execute('INSERT INTO session_kinds VALUES(?,?)', (sid, kind))
        if resume_mode:
            self.execute('INSERT INTO session_resume VALUES(?,?)', (sid, resume_mode))
        self.workspaces.touch(root)
        try:
            worker_argv = [sys.executable,'--aterus-worker','windows' if os.name=='nt' else 'posix'] if getattr(sys,'frozen',False) else [sys.executable,str(ROOT / ('windows_worker.py' if os.name=='nt' else 'pty_worker.py'))]
            worker = subprocess.Popen(worker_argv, stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
        except OSError:
            self.execute("UPDATE sessions SET state='failed' WHERE id=?", (sid,))
            self._drop_signals(sid)
            raise ApiError('The agent could not be started on this computer.', 'AGENT_START_FAILED')
        try:
            worker.stdin.write((json.dumps({'cwd': str(cwd), 'argv': argv, 'environment': environment or {}}) + '\n').encode())
            worker.stdin.flush()
        except (BrokenPipeError, OSError):
            worker.communicate(timeout=5)
            self.execute("UPDATE sessions SET state='failed' WHERE id=?", (sid,))
            self._drop_signals(sid)
            raise ApiError('The agent could not be started on this computer.', 'AGENT_START_FAILED')
        self.live[sid] = worker
        self.activity[sid] = time.monotonic()
        if kind == 'login':
            self.login_sessions.add(sid)
        collector = threading.Thread(target=self.collect, args=(sid, worker), daemon=True)
        self.collectors.add(collector)
        collector.start()
        session = self.session(sid)
        if resume_mode:
            session['resume_mode'] = resume_mode
        return session

    def _refuse_open(self, agent, native):
        """One Aterus session continues an earlier session at a time (copies do not count)."""
        with self.lock:
            for sid in list(self.live):
                rows = self.db.execute('SELECT s.agent, s.native_id, r.mode FROM sessions s '
                                       'LEFT JOIN session_resume r ON r.session_id = s.id WHERE s.id=?', (sid,)).fetchall()
                if rows and rows[0]['agent'] == agent and rows[0]['native_id'] == native and rows[0]['mode'] != 'fork':
                    raise ApiError('That session is already open in Aterus. Switch to it in Sessions.', 'NATIVE_SESSION_OPEN')

    def resume_plan(self, agent, cwd, native, mode='continue', model='', check_open=True):
        """How to continue one of the agent's own sessions: ('continue' or 'fork', argv).

        The id must be the one session with it that the agent's store lists for this folder.
        It is refused if an Aterus session of it is open. While the original looks open on the
        laptop (written in the last 2 minutes, or the agent running in this folder), Pi
        continues a copy and Gemini, which has neither a lock nor copies, is refused; Codex and
        Kiro refuse a second writer themselves. Claude Code continues a copy if it was used in
        the last day."""
        import agents
        if mode not in ('continue', 'fork'):
            raise ValueError('mode must be continue or fork')
        item = agents.validate_resume(agent, cwd, native)
        fork = mode == 'fork'
        # Looking for the agent's process costs a ps and a few lsof calls: only where the answer
        # can change what happens (Codex and Kiro refuse a second writer themselves).
        def active():
            return bool(item.get('active')) or agents.agent_running_in(agent, cwd)
        if agent == 'claude':
            fork = fork or time.time() - item.get('updated', 0) < FORK_SECONDS or active()
        elif agent == 'pi':
            fork = fork or active()
        elif agent == 'gemini' and active():
            raise ApiError('Gemini is still open in this folder on the computer. Close it there first, then continue here.',
                           'NATIVE_SESSION_ACTIVE')
        if check_open and not fork:
            self._refuse_open(agent, native)
        return ('fork' if fork else 'continue'), agent_command(agent, model, native, fork=fork)

    def discover_live(self, origin, password='', username='opencode'):
        import live_attach
        server = live_attach.OpenCodeServer(origin, self.workspace, password, username)
        sessions = server.sessions()
        source = secrets.token_hex(16)
        now = time.monotonic()
        self.external_sources = {key: item for key, item in self.external_sources.items() if now - item[1] < 600}
        if len(self.external_sources) >= 12:
            raise ValueError('Too many live sources; wait ten minutes before registering more')
        self.external_sources[source] = (server, now)
        return {'source': source, 'sessions': sessions, 'version': server.version, 'expires_in': 600}

    def attach_live(self, source, native):
        item = self.external_sources.get(source)
        if not item or time.monotonic() - item[1] >= 600:
            raise ValueError('Live discovery expired; discover the endpoint again')
        server = item[0]
        native_session, argv, environment = server.attach(native)
        session = self.start({'agent': 'opencode', 'cwd': native_session['cwd'], 'title': 'Live: ' + native_session['title']}, launch=argv, environment=environment)
        self.execute('INSERT INTO attachments VALUES(?,?,?)', (session['id'], 'opencode-live', server.origin))
        self.execute('UPDATE sessions SET native_id=? WHERE id=?', (native, session['id']))
        return self.session(session['id'])

    def attach_terminal_view(self, reference):
        record = self.external_records.get(reference)
        if not record:
            raise ValueError('Discover external terminals again before selecting one')
        self.terminal_view.read(record)
        sid = secrets.token_hex(12)
        self.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)', (sid, 'kiro' if record['agent'] == 'kiro-cli' else record['agent'], 'External Terminal (read only)', record['cwd'], time.time(), 'viewing', None, '', ''))
        self.execute('INSERT INTO attachments VALUES(?,?,?)', (sid, 'terminal-view', reference))
        try:
            root = self.workspaces.containing(Path(record['cwd']).resolve())
        except (OSError, RuntimeError, TypeError, ValueError):
            root = None
        if root is not None:
            self.execute('INSERT INTO session_roots VALUES(?,?)', (sid, str(root)))
        self.external_records[sid] = record
        return self.session(sid)

    def collect(self, sid, worker):
        exit_code = -1
        try:
            with open(self.data / (sid + '.log'), 'ab') as log:
                for line in worker.stdout:
                    try:
                        event = json.loads(line)
                        if 'output' in event:
                            data = base64.b64decode(event['output'])
                            log.write(data)
                            if sid in self.signal_sessions:
                                self.signal_output(sid, data)
                            if sid in self.context_watch:
                                self.context_output(sid, data)
                            log.flush()
                            self.activity[sid] = time.monotonic()
                            self.output_changed()
                        if 'exit' in event:
                            exit_code = event['exit']
                    except (ValueError, KeyError):
                        log.write(line)
                        log.flush()
        finally:
            worker.wait()
            worker.stdout.close()
            worker.stdin.close()
            with self.lock:
                # Owned workers still need finalization if their project moved.
                session = self.rows('SELECT sessions.state,sessions.agent,attachments.kind AS attachment_kind FROM sessions LEFT JOIN attachments ON sessions.id=attachments.session_id WHERE sessions.id=?', (sid,))[0]
                self.execute('UPDATE sessions SET state=?,exit_code=? WHERE id=?',
                             (('detached' if session.get('attachment_kind') == 'opencode-live' else 'stopped') if session['state'] == 'stopping' else ('exited' if exit_code == 0 else 'failed'), exit_code, sid))
                self.session_ended(sid, session['agent'])
                self.live.pop(sid, None)
                self.collectors.discard(threading.current_thread())
            self.output_changed()

    def control(self, sid, event):
        with self.lock:
            session = self.session(sid)
            if session.get('attachment_kind') == 'terminal-view':
                if event.get('stop'):
                    self.execute("UPDATE sessions SET state='detached' WHERE id=?", (sid,))
                    return
                raise ValueError('This external Terminal view is read-only; control it in the original terminal')
            worker = self.live.get(sid)
            if not worker or worker.poll() is not None:
                raise ValueError('This terminal is no longer running')
            if session['state'] == 'stopping' and not event.get('stop'):
                raise ValueError('This terminal is stopping')
            try:
                worker.stdin.write((json.dumps(event) + '\n').encode())
                worker.stdin.flush()
                if event.get('stop'):
                    self.execute("UPDATE sessions SET state='stopping' WHERE id=?", (sid,))
                    self.output_changed()  # live streams report 'stopping' at once
                self.activity[sid] = time.monotonic()
            except (BrokenPipeError, OSError):
                raise ValueError('Terminal has closed')

    def remember_input(self, sid, text):
        """Keep the last 20 lines typed into a running session, in memory only.

        Keys sent one at a time make one line: Enter ends it, Backspace and Ctrl-U edit it, and
        escape sequences (arrow keys) are not text. Each line is at most 400 characters and keeps
        the log size from when its first key was typed. Call before the input is delivered.
        """
        with self.lock:
            # Sign-in prompts may take an API key: nothing typed there is kept.
            if sid not in self.live or sid in self.login_sessions:
                return
            try:
                size = (self.data / (sid + '.log')).stat().st_size
            except OSError:
                size = 0
            self.last_input[sid] = size  # any input answers a question asked before it
            watched = self.context_watch.get(sid)
            if watched and not watched['sent']:
                watched['sent'], watched['since'] = True, time.monotonic()
            self.asking.pop(sid, None)
            record = self.signal_sessions.get(sid)
            if record and record['events']:
                # Hook lines written before this input are answered too, even if not read yet.
                try:
                    record['offset'] = os.stat(record['events'], follow_symlinks=False).st_size
                except OSError:
                    pass
            start, line = self.typing.pop(sid, (size, ''))
            lines = self.typed.setdefault(sid, collections.deque(maxlen=20))
            for key in _INPUT_KEYS.sub('', str(text)):
                if key in '\r\n':
                    if line.strip():
                        lines.append((start, line.strip()))
                    line = ''
                elif key in '\x7f\x08':
                    line = line[:-1]
                elif key == '\x15':
                    line = ''
                elif key.isprintable() and len(line) < 400:
                    if not line:
                        start = size
                    line += key
            if line:
                self.typing[sid] = (start, line)

    def problem(self, sid):
        """The code of a known problem in the session's recent output, or ''.

        Read only for sessions this process started: an ended one keeps the code it had at the end,
        and one from before a restart reports nothing (its typed lines and kind are not known).
        """
        session = self.session(sid)
        with self.lock:
            if sid in self.login_sessions:
                return ''
            if sid not in self.live:
                return self.ended_problems.get(sid, '')
        return self._problem(sid, session['agent'])

    # ---- Question signals (opt-in per agent; agents.signal_launch has the sources).

    def agent_signals(self):
        import agents
        return {agent: self.setting('agent_signal.' + agent) == '1' for agent in agents.SIGNAL_AGENTS}

    def relay_address(self):
        """The relay Worker this computer would use, or '' for none. Empty is the default."""
        return self.setting('relay') or ''

    def set_relay_address(self, value):
        """Store a relay address, or clear it. Storing one starts nothing by itself."""
        from connectivity import relay_origin
        origin = relay_origin(value)
        self.execute('INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)', ('relay', origin))
        return {'relay': origin}

    def set_agent_signal(self, agent, enabled):
        import agents
        if agent not in agents.SIGNAL_AGENTS:
            raise ValueError('That agent has no question signal')
        self.execute('INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)',
                     ('agent_signal.' + agent, '1' if enabled else '0'))
        return self.agent_signals()

    def _signal_folder(self):
        """<data>/signals, a real 0700 folder of this user. A link or anything else there is
        refused (OSError), so signal files are never made through it."""
        folder = self.data / 'signals'
        try:
            os.mkdir(folder, 0o700)
        except FileExistsError:
            pass
        info = os.lstat(folder)
        if not stat.S_ISDIR(info.st_mode) or (hasattr(os, 'getuid') and info.st_uid != os.getuid()):
            raise OSError(errno.ENOTDIR, 'signals is not a private folder')
        os.chmod(folder, 0o700)  # checked above to be a real folder, not a link
        return folder

    def _clear_signal_files(self):
        """Files left by sessions of an earlier run (a crash or power cut) are no longer used."""
        folder = self.data / 'signals'
        if folder.is_symlink() or not folder.is_dir():
            return
        for item in folder.iterdir():
            try:
                if item.is_file() or item.is_symlink():
                    item.unlink()
            except OSError:
                pass

    def signal_launch(self, sid, agent, argv):
        """(argv, env) for a new session: unchanged unless the owner switched this agent's signal
        on. Never fails a start: without its files the session simply runs without signals."""
        import agents
        if agent not in agents.SIGNAL_AGENTS or not self.agent_signals().get(agent):
            return argv, {}
        try:
            folder = self._signal_folder()
            events = agents._private_file(folder / (sid + '.events'), '')
            argv, env, files = agents.signal_launch(agent, argv, events, folder, sid)
        except (OSError, ValueError):
            self._drop_signals(sid)
            return argv, {}
        with self.lock:
            self.signal_sessions[sid] = {'agent': agent, 'events': events, 'offset': 0, 'carry': b'',
                                         'files': [events, *files]}
        return argv, env

    def _raise_question(self, sid, kind):
        with self.lock:
            # Not once the session has ended, even if a signal was read just before.
            if sid in self.asking or sid not in self.live or sid not in self.signal_sessions:
                return
            self.episodes[sid] += 1
            self.asking[sid] = {'kind': kind, 'since': time.time(), 'episode': self.episodes[sid]}
            episode = self.episodes[sid]
        self.output_changed()
        self.notify_question(sid, episode)

    def signal_output(self, sid, data):
        """Scan a chunk of the session's output. Called only by its collector thread, so the
        scan runs outside the lock; requests never wait for it."""
        import agents
        with self.lock:
            record = self.signal_sessions.get(sid)
            if not record:
                return
            agent, carry = record['agent'], record['carry']
        found, carry = agents.scan_signals(agent, data, carry)
        with self.lock:
            record['carry'] = carry
            # A hook file (Claude Code) is read here too, at most twice a second, so a question
            # reaches a phone's lock screen even when no page is open to ask.
            now = time.monotonic()
            if record['events'] and now - record.get('checked', 0) >= 0.5:
                record['checked'] = now
                found += self._read_signal_file(sid)
        for kind in found[:1]:
            self._raise_question(sid, kind)

    def _read_signal_file(self, sid):
        """New complete lines of the session's hook file, at most 4 KB per call. A line longer
        than that is not a signal and is skipped."""
        import agents
        record = self.signal_sessions.get(sid)
        if not record or not record['events']:
            return []
        try:
            descriptor = os.open(record['events'], os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0))
        except OSError:
            return []
        with os.fdopen(descriptor, 'rb') as stream:
            size = os.fstat(stream.fileno()).st_size
            stream.seek(record['offset'])
            chunk = stream.read(4096)
        if not chunk:
            return []
        end = chunk.rfind(b'\n') + 1
        if not end:
            record['offset'] = size if len(chunk) == 4096 else record['offset']
            return []
        record['offset'] += end
        return agents.signal_events(chunk[:end])

    def attention_state(self, sid):
        """The open question of a running session ({kind, since, episode}), or None."""
        with self.lock:
            if sid not in self.live or sid in self.login_sessions:
                return None
            kinds = self._read_signal_file(sid)
        for kind in kinds[:1]:
            self._raise_question(sid, kind)
        with self.lock:
            state = self.asking.get(sid)
            return dict(state) if state else None

    def _drop_signals(self, sid):
        with self.lock:
            record = self.signal_sessions.pop(sid, None)
            self.asking.pop(sid, None)
            self.episodes.pop(sid, None)
            self.push_episode_sent.pop(sid, None)
            self.push_session_sent.pop(sid, None)
        for path in (record or {}).get('files', ()):
            try:
                os.unlink(path)
            except OSError:
                pass
        if not record:
            for suffix in ('.events', '-gemini.json', '-claude.json'):
                try:
                    os.unlink(self.data / 'signals' / (sid + suffix))
                except OSError:
                    pass

    # Push to iPhone.

    def _push_signing_key(self):
        """The host's VAPID key, made on first use in the data folder (0600, never via a link)."""
        import push
        with self.lock:
            if self.push_key is None:
                self.push_key = push.load_key(self.data / 'vapid.pem')
            return self.push_key

    def push_status(self, device):
        import push
        key = None
        if push.available():
            try:
                key = push.public_key(self._push_signing_key())
            except Exception:  # noqa: BLE001 - any unreadable key means push is off, never a crash
                key = None
        rows = self.rows('SELECT show_text, quiet_start, quiet_end FROM push_subscriptions WHERE device=?', (device,))
        row = rows[0] if rows else {}
        return {'available': key is not None, 'key': key, 'subscribed': bool(rows),
                'show_text': bool(row.get('show_text')), 'quiet_start': row.get('quiet_start'),
                'quiet_end': row.get('quiet_end')}

    def push_subscribe(self, device, endpoint, p256dh, auth, origin):
        """One subscription per device and per endpoint; a device's settings stay when its
        browser hands out a new endpoint (every launch sends it again)."""
        import push
        if not push.available():
            raise ApiError('Push is not available on this computer.', 'PUSH_UNAVAILABLE')
        try:
            push.check_endpoint(endpoint)
        except ValueError:
            raise ApiError('That push service is not one Aterus sends to.', 'PUSH_ENDPOINT_REJECTED') from None
        try:
            push.check_keys(p256dh, auth)
        except ValueError:
            raise ApiError('The browser sent push keys Aterus cannot use.', 'PUSH_KEYS_INVALID') from None
        with self.lock:
            if not self.db.execute('SELECT 1 FROM devices WHERE hash=?', (device,)).fetchone():
                raise ApiError('That device is no longer paired.', 'DEVICE_NOT_FOUND')
            # A browser keeps its endpoint when paired again as a new device: the newer one wins.
            self.db.execute('DELETE FROM push_subscriptions WHERE endpoint=? AND device<>?', (endpoint, device))
            self.db.execute('INSERT INTO push_subscriptions(device, endpoint, p256dh, auth, origin, created) VALUES(?,?,?,?,?,?)'
                            ' ON CONFLICT(device) DO UPDATE SET endpoint=excluded.endpoint, p256dh=excluded.p256dh,'
                            ' auth=excluded.auth, origin=excluded.origin',
                            (device, endpoint, p256dh, auth, origin, time.time()))
            self.db.commit()
        return self.push_status(device)

    def push_unsubscribe(self, device):
        self._drop_subscription(device)
        return self.push_status(device)

    def _drop_subscription(self, device, endpoint=None):
        """Delete a device's subscription (only at that endpoint, if given) and its counters."""
        with self.lock:
            if endpoint is None:
                self.db.execute('DELETE FROM push_subscriptions WHERE device=?', (device,))
            else:
                self.db.execute('DELETE FROM push_subscriptions WHERE device=? AND endpoint=?', (device, endpoint))
            self.db.commit()
            self.push_device_sent.pop(device, None)
            if not self.push_tests.get(device):
                self.push_tests.pop(device, None)

    def push_settings(self, device, show_text, quiet_start, quiet_end, tz):
        """show_text: agent and session name on the lock screen. quiet_start/quiet_end: minutes
        after midnight on the phone, both or neither. tz: the phone's getTimezoneOffset()."""
        def minute(value):
            return isinstance(value, int) and not isinstance(value, bool) and 0 <= value < 1440
        if not isinstance(show_text, bool):
            raise ApiError('show_text must be true or false.', 'PUSH_SETTINGS_INVALID')
        if (quiet_start, quiet_end) != (None, None) and not (minute(quiet_start) and minute(quiet_end) and quiet_start != quiet_end):
            raise ApiError('Quiet hours need a start and an end time that differ.', 'PUSH_SETTINGS_INVALID')
        if not isinstance(tz, int) or isinstance(tz, bool) or not -840 <= tz <= 840:
            raise ApiError('Unknown time zone offset.', 'PUSH_SETTINGS_INVALID')
        with self.lock:
            changed = self.db.execute('UPDATE push_subscriptions SET show_text=?, quiet_start=?, quiet_end=?, tz=? WHERE device=?',
                                      (int(show_text), quiet_start, quiet_end, tz, device)).rowcount
            self.db.commit()
        if not changed:
            raise ApiError('Turn on notifications on this device first.', 'PUSH_NOT_SUBSCRIBED')
        return self.push_status(device)

    def push_test(self, device):
        """Send a test alert to this device: False once 3 were sent in the last hour."""
        import push
        if not push.available():
            raise ApiError('Push is not available on this computer.', 'PUSH_UNAVAILABLE')
        rows = self.rows('SELECT * FROM push_subscriptions WHERE device=?', (device,))
        if not rows:
            raise ApiError('Turn on notifications on this device first.', 'PUSH_NOT_SUBSCRIBED')
        now = time.time()
        with self.lock:
            sent = self.push_tests[device]
            while sent and now - sent[0] >= 3600:
                sent.popleft()
            for other in [key for key, times in self.push_tests.items() if key != device and times and now - times[-1] >= 3600]:
                del self.push_tests[other]
            if len(sent) >= PUSH_TESTS_HOURLY:
                return False
            sent.append(now)
        message = {'v': 1, 'kind': 'test', 'title': 'Aterus', 'body': 'Notifications work on this device.'}
        self._push_dispatch([(rows[0], message, None)])
        return True

    def forget_device(self, digest):
        """Sign a device out for good: revoke and sign-out both end here.

        The row is the whole record of that device, the sealed channel included — its room, this
        computer's private key for it, and the phone's public key are columns on it, so deleting
        the row is what takes them away. With secure_delete on, the bytes go too.
        """
        with self.lock:
            self.db.execute('DELETE FROM devices WHERE hash=?', (digest,))
            self.db.execute('DELETE FROM push_subscriptions WHERE device=?', (digest,))
            self.db.commit()
            self.push_device_sent.pop(digest, None)
            self.push_tests.pop(digest, None)

    @staticmethod
    def _quiet(row, now):
        start, end = row['quiet_start'], row['quiet_end']
        if start is None or end is None:
            return False
        local = (int(now // 60) - int(row['tz'] or 0)) % 1440
        return start <= local < end if start < end else (local >= start or local < end)

    def notify_question(self, sid, episode):
        """Alert subscribed devices that a session asks a question: once per question, at most
        once per session every 2 minutes and 20 times per device per hour, never in a device's
        quiet hours. A question asked within the 2 minutes is alerted when they end, if it is
        still open then. The question itself is never sent."""
        import push
        if not push.available():
            return
        now = time.time()
        targets = []
        with self.lock:
            if self.push_episode_sent.get(sid) == episode:
                return
            self.push_episode_sent[sid] = episode
            last = self.push_session_sent.get(sid)
            if last is not None and now - last < PUSH_SESSION_GAP:
                self.push_timer(PUSH_SESSION_GAP - (now - last), lambda: self._notify_later(sid, episode))
                return
            session = self.db.execute('SELECT agent, title FROM sessions WHERE id=?', (sid,)).fetchone()
            rows = [dict(row) for row in self.db.execute(
                'SELECT push_subscriptions.*, devices.seen AS seen, devices.created AS paired, devices.hash AS hash'
                ' FROM push_subscriptions LEFT JOIN devices ON devices.hash=push_subscriptions.device')]
            origins = self.current_origins() if self.current_origins else None
            for row in rows:
                if row['hash'] is None or now - row['seen'] > DEVICE_IDLE_LIMIT or \
                        now - self.paired_at({'seen': row['seen'], 'created': row['paired']}) > DEVICE_LIFETIME:
                    # Signed out by time: the subscription goes with it.
                    self.db.execute('DELETE FROM push_subscriptions WHERE device=?', (row['device'],))
                    self.push_device_sent.pop(row['device'], None)
                    continue
                if origins is not None and row['origin'] not in origins:
                    continue
                if self._quiet(row, now):
                    continue
                sent = self.push_device_sent[row['device']]
                while sent and now - sent[0] >= 3600:
                    sent.popleft()
                for other in [key for key, times in self.push_device_sent.items() if not times]:
                    if other != row['device']:
                        del self.push_device_sent[other]
                if len(sent) >= PUSH_DEVICE_HOURLY:
                    continue
                sent.append(now)
                if row['show_text'] and session:
                    title = AGENTS.get(session['agent'], (session['agent'],))[0] + ' needs you'
                    body = (session['title'] or 'A session')[:80] + ' is waiting for your answer.'
                else:
                    title, body = PUSH_GENERIC
                targets.append((row, {'v': 1, 'kind': 'question', 'title': title, 'body': body, 'session': sid},
                                push.topic(self.push_topic_key, sid)))
            self.db.commit()
            if targets:
                self.push_session_sent[sid] = now
        self._push_dispatch(targets)

    def _notify_later(self, sid, episode):
        """End of a session's 2-minute gap: alert the question asked during it, if still open."""
        with self.lock:
            if getattr(self, 'closing', False) or (self.asking.get(sid) or {}).get('episode') != episode:
                return
            self.push_episode_sent.pop(sid, None)
        self.notify_question(sid, episode)

    def _push_dispatch(self, targets):
        """Encrypt and send outside the lock, on a thread of its own unless push_async is off.
        A subscription the push service says is gone (404, 410) is deleted."""
        import http.client
        import push
        if not targets:
            return

        def run():
            sender = self.push_sender or push.send
            for row, message, topic in targets:
                # Revoked, signed out or turned off since this alert was chosen: not sent.
                try:
                    if not self.rows('SELECT 1 FROM push_subscriptions WHERE device=? AND endpoint=?',
                                     (row['device'], row['endpoint'])):
                        continue
                except sqlite3.ProgrammingError:
                    return  # the hub closed meanwhile
                try:
                    key = self._push_signing_key()
                    body = push.encrypt(json.dumps(message, separators=(',', ':')).encode(), row['p256dh'], row['auth'])
                    headers = {'TTL': str(PUSH_TTL), 'Urgency': 'high',
                               'Authorization': push.vapid_header(key, row['endpoint'], row['origin'])}
                    if topic:
                        headers['Topic'] = topic
                    status = sender(row['endpoint'], body, headers)
                except (OSError, ValueError, http.client.HTTPException):
                    continue
                if status in (404, 410):
                    try:
                        self._drop_subscription(row['device'], row['endpoint'])
                    except sqlite3.ProgrammingError:
                        pass  # the hub closed meanwhile
        if self.push_async:
            threading.Thread(target=run, name='aterus-push', daemon=True).start()
        else:
            run()

    def question(self, sid, agent=None):
        """Which question a running session's agent is waiting on: the fixed id of an approval
        question in verified wording asked after the last input, 'signal' when the agent only
        announced one, or '' when it is not waiting. Sign-in and ended sessions never wait.

        The id names the question; the question's own text never leaves this computer."""
        import agents
        signalled = bool(self.attention_state(sid))
        fallback = 'signal' if signalled else ''
        with self.lock:
            if sid not in self.live or sid in self.login_sessions:
                return fallback
            since = self.last_input.get(sid, 0)
        if agent is None:
            agent = self.session(sid)['agent']
        if agent not in agents.ATTENTION_PATTERNS:
            return fallback
        log = self.data / (sid + '.log')
        try:
            with open(log, 'rb') as stream:
                stream.seek(max(0, log.stat().st_size - agents.PROBLEM_WINDOW))
                start = stream.tell()
                tail = stream.read(agents.PROBLEM_WINDOW)
        except OSError:
            return fallback
        return agents.question_prompt(agent, tail, start, since) or fallback

    def attention(self, sid, agent=None):
        """Whether a running session's agent is waiting on a question."""
        return bool(self.question(sid, agent))

    def _problem(self, sid, agent):
        import agents
        log = self.data / (sid + '.log')
        try:
            with open(log, 'rb') as stream:
                stream.seek(max(0, log.stat().st_size - agents.PROBLEM_WINDOW))
                start = stream.tell()
                tail = stream.read(agents.PROBLEM_WINDOW)
        except FileNotFoundError:
            return ''
        with self.lock:
            typed = tuple(self.typed.get(sid, ())) + ((self.typing[sid],) if sid in self.typing else ())
        return agents.problem_code(agent, tail, typed, start)

    def session_ended(self, sid, agent):
        """Keep the final problem code and free the session's typed lines. Call before live.pop."""
        with self.lock:
            code = '' if sid in self.login_sessions else self._problem(sid, agent)
            if code:
                self.ended_problems[sid] = code
            self.typed.pop(sid, None)
            self.typing.pop(sid, None)
            self.last_input.pop(sid, None)
            self.login_sessions.discard(sid)
        self._drop_signals(sid)

    def output_changed(self):
        """Wake live output streams: new output, a state change, or the host closing."""
        with self.output_signal:
            self.output_signal.notify_all()

    def close(self):
        # Streams end first, so none outlives this host (for example on a workspace change).
        self.closing = True
        self.output_changed()
        if self.connection:
            self.connection.stop()
        self.stop_all()
        self.db.close()
        self.workspaces.close()
        self.instance_lock.close()

    def locate(self, request, root=None, owner=True):
        """(workspace root, real folder) for a request naming either a workspace id and a folder
        inside it (what phones send) or a full path (the owner's typed path; older clients).

        The folder must be a real folder inside a listed workspace after links are resolved;
        `root`, when given, is the workspace it must be in (a handoff stays in its source's)."""
        workspace_id = request.get('workspace')
        if workspace_id:
            if root is not None:
                raise ApiError('Choose a folder inside one of your workspaces.', 'WORKSPACE_OUTSIDE')
            root = self.workspaces.get(str(workspace_id))['path']
            target = Path(root, *folder_parts(str(request.get('folder') or '')))
        else:
            text = str(request.get('cwd') or root or self.workspace)
            target = Path(os.path.expanduser(text))
            if not target.is_absolute() or '\x00' in text:
                raise ApiError('Choose a folder inside one of your workspaces.', 'WORKSPACE_OUTSIDE')
        try:
            target = target.resolve()
        except (OSError, RuntimeError):
            raise ApiError('Choose a folder inside one of your workspaces.', 'WORKSPACE_OUTSIDE') from None
        if root is None:
            root = self.workspaces.containing(target)
        elif not self.workspaces.allowed(str(root)):
            root = None
        if root is None or not workspaces._inside(target, Path(root)):
            raise ApiError('Choose a folder inside one of your workspaces.', 'WORKSPACE_OUTSIDE')
        if not owner:
            # Phones get the same rules as the folder picker: visible, plain folder names only.
            folder_parts(Path(os.path.relpath(target, root)).as_posix() if target != Path(root) else '')
        if not target.is_dir():
            raise ApiError('That folder no longer exists on this computer.', 'WORKSPACE_MISSING')
        return str(root), target

    def workspace_path(self, cwd):
        return self.locate({'cwd': cwd})[1]

    def private_paths(self):
        """Local folders an error message must never carry."""
        try:
            listed = [entry['path'] for entry in self.workspaces.list(paths=True)]
        except (sqlite3.Error, AttributeError):
            listed = []  # the hub is closing
        return (str(self.data), self.workspace, *listed)

    def upload(self, sid, name, encoded):
        session = self.session(sid)
        if os.name == 'nt':
            raise ValueError('Windows uploads are not enabled until reparse-point-safe writes are verified')
        if not isinstance(name, str) or not name or len(name) > 120 or Path(name).name != name or name.startswith('.') or any(ord(c) < 32 for c in name):
            raise ValueError('Use a plain visible filename')
        try:
            content = base64.b64decode(encoded, validate=True)
        except (ValueError, TypeError):
            raise ValueError('Invalid file encoding')
        if len(content) > 4 * 1024 * 1024:
            raise ValueError('Upload limit is 4 MiB')
        # dir_fd plus O_NOFOLLOW keeps a concurrently swapped uploads symlink out.
        root_fd = self.project_directory(session)
        try:
            try:
                os.mkdir('uploads', mode=0o700, dir_fd=root_fd)
            except FileExistsError:
                pass
            directory = os.open('uploads', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root_fd)
            try:
                fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
                with os.fdopen(fd, 'wb') as stream:
                    stream.write(content)
            finally:
                os.close(directory)
        finally:
            os.close(root_fd)
        return {'path': 'uploads/' + name, 'size': len(content)}

    def stop_all(self):
        collectors = list(self.collectors)
        for sid in list(self.live):
            try:
                self.control(sid, {'stop': True})
            except ValueError:
                pass
        for worker in list(self.live.values()):
            try:
                worker.wait(timeout=5)
            except subprocess.TimeoutExpired:
                worker.kill()
                worker.wait()
        for collector in collectors:
            collector.join(timeout=5)
