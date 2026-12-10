"""Workspaces: the folders the owner lets agents use.

The owner adds folders on the computer, with the system folder dialog or by typing a path.
Sessions run inside one of them, and every file and folder API is bounded to the session's
own workspace through a descriptor opened when the folder was added (never following links).
Phones see ids and names only, never paths. The folder Aterus started with is always listed.
"""
import os
import secrets
import sys
import threading
import time
import unicodedata
from pathlib import Path

from errors import ApiError

LIMIT = 50
PATH_LIMIT = 1024
PICK_SECONDS = 600

# Folders that hold the system, not projects: refused with everything inside them.
SYSTEM_TREES = (
    '/System', '/Library', '/Applications', '/bin', '/sbin', '/usr', '/etc', '/dev', '/cores', '/opt', '/lib',
    '/lib32', '/lib64', '/libx32', '/boot', '/proc', '/sys', '/run', '/snap', '/root', '/var', '/private/etc',
    '/private/var',
)
# Exceptions inside those trees where projects may live (temporary folders).
PROJECT_TREES = ('/private/var/folders', '/private/tmp', '/var/folders', '/var/tmp')
# Folders that are refused themselves, while folders inside them may be chosen.
CONTAINERS = ('/', '/tmp', '/private', '/private/tmp', '/private/var/folders', '/var/folders', '/var/tmp',
              '/Volumes', '/Users', '/home', '/mnt', '/media', '/srv')
# Inside the home folder.
HOME_TREES = ('Library', 'AppData', 'Applications')

MESSAGES = {
    'text': 'Type the full path of a folder on this computer.',
    'link': 'Choose the folder itself, not a link to it.',
    'home': 'Choose a project folder, not your home folder or a folder that holds it.',
    'system': 'System folders cannot be workspaces.',
    'hidden': 'Hidden folders cannot be workspaces.',
    'data': 'The folder where Aterus keeps its own data cannot be a workspace.',
}


def _refuse(reason):
    return ApiError(MESSAGES[reason], 'WORKSPACE_REFUSED')


def _windows_trees(home):
    trees = [home / name for name in HOME_TREES]
    for name in ('SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'ProgramW6432'):
        value = os.environ.get(name)
        if value:
            trees.append(Path(value))
    return trees


def _folded():
    # macOS and Windows file systems ignore case (and macOS, Unicode normalization) by default.
    return sys.platform == 'darwin' or os.name == 'nt'


def _key(path):
    text = str(path)
    return unicodedata.normalize('NFC', text).casefold() if _folded() else text


def _inside(path, parent):
    """Whether `path` is `parent` or inside it, as the file system compares names."""
    try:
        Path(_key(path)).relative_to(Path(_key(parent)))
        return True
    except ValueError:
        return False


def _canonical(path):
    """The path as the file system spells it (macOS keeps the case it was typed in)."""
    if sys.platform != 'darwin':
        return path
    try:
        import fcntl
        descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            spelled = fcntl.fcntl(descriptor, fcntl.F_GETPATH, bytes(1024)).split(b'\0', 1)[0]
        finally:
            os.close(descriptor)
        return Path(os.fsdecode(spelled)) if spelled else path
    except (AttributeError, OSError, ValueError):
        return path


def is_system(path, home):
    """Whether a real path is a system folder, inside one, or a container of projects itself."""
    path = Path(path)
    if _key(path) in {_key(item) for item in CONTAINERS} or path == Path(path.anchor):
        return True
    if any(_inside(path, Path(tree)) for tree in PROJECT_TREES):
        return False
    if any(_inside(path, Path(tree)) for tree in SYSTEM_TREES):
        return True
    return any(_inside(path, Path(home) / name) for name in HOME_TREES) or (
        os.name == 'nt' and any(_inside(path, tree) for tree in _windows_trees(Path(home))))


def check_folder(text, *, home, data):
    """The real path of a folder the owner may add, or ApiError with a fixed message.

    Refused: the home folder and any folder that holds it, system folders, hidden folders and
    folders inside them, a link (even to an allowed folder), and the Aterus data folder, any
    folder inside it or holding it. The path is never repeated in the message.
    """
    if not isinstance(text, str) or not 0 < len(text) <= PATH_LIMIT or '\x00' in text:
        raise _refuse('text')
    given = Path(os.path.expanduser(text.strip()))
    if not given.is_absolute():
        raise _refuse('text')
    if os.path.islink(str(given).rstrip('/\\') or str(given)):
        raise _refuse('link')
    try:
        path = given.resolve(strict=True)
    except (OSError, RuntimeError):
        raise ApiError('That folder does not exist on this computer.', 'WORKSPACE_MISSING') from None
    if not path.is_dir():
        raise ApiError('That folder does not exist on this computer.', 'WORKSPACE_MISSING')
    path = _canonical(path)
    home, data = Path(home).resolve(), Path(data).resolve()
    if _inside(home, path):
        raise _refuse('home')
    if _inside(path, data) or _inside(data, path):
        raise _refuse('data')
    if any(part.startswith('.') for part in path.parts[1:]):
        raise _refuse('hidden')
    if is_system(path, home):
        raise _refuse('system')
    return path


def _run(argv, timeout):
    import subprocess
    try:
        done = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        return 1, ''
    return done.returncode, done.stdout.decode('utf-8', errors='replace')


def choose_folder(platform=None, run=_run, which=None):
    """Show the computer's own folder dialog: the chosen path, or None if it was cancelled.

    Each program is run directly, never through a shell. Without a dialog (Windows, or Linux
    without zenity) the owner types the path instead.
    """
    import shutil
    platform = platform or sys.platform
    which = which or shutil.which
    if platform == 'darwin':
        argv = ['/usr/bin/osascript', '-e', 'activate', '-e',
                'POSIX path of (choose folder with prompt "Choose a folder Aterus agents may use")']
    elif platform.startswith('linux') and which('zenity'):
        argv = [which('zenity'), '--file-selection', '--directory', '--title=Choose a folder Aterus agents may use']
    else:
        raise ApiError('This computer has no folder dialog Aterus can open. Type the folder path instead.',
                       'PICKER_UNAVAILABLE')
    code, output = run(argv, PICK_SECONDS)
    # osascript and zenity both exit 1 when the dialog is cancelled.
    if code == 1:
        return None
    if code != 0:
        raise ApiError('The folder dialog could not be opened. Type the folder path instead.', 'PICKER_FAILED')
    chosen = output.strip('\r\n')
    return chosen or None


class Workspaces:
    """The allowed folders, kept in the hub's database, with a pinned descriptor each."""

    def __init__(self, db, default, *, home, data, lock=None):
        self.db = db
        self.home, self.data = Path(home), Path(data)
        self.default = Path(default).resolve()
        # The hub passes its own lock: the database connection is shared with it.
        self.lock = lock or threading.RLock()
        self.descriptors = {}
        with self.lock:
            self.db.execute('CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY, path TEXT UNIQUE,'
                            ' pinned INTEGER DEFAULT 0, added REAL, used REAL)')
            # The folder Aterus started with is listed without the add checks: the owner chose it
            # when starting Aterus, as before workspaces could be added.
            self.db.execute('INSERT OR IGNORE INTO workspaces(id, path, pinned, added, used) VALUES(?,?,0,?,NULL)',
                            (secrets.token_urlsafe(12), str(self.default), time.time()))
            self.db.commit()
            for row in self.db.execute('SELECT path FROM workspaces').fetchall():
                self._open(row['path'])
            self.default_id = self._row_by_path(str(self.default))['id']

    # ---- descriptors

    def _open(self, path):
        if os.name == 'nt':
            self.descriptors[path] = None
            return None
        try:
            descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        except OSError:
            descriptor = None
        else:
            # Only the folder that was added: a path whose real place moved is not reopened.
            try:
                same = Path(path).resolve(strict=True) == Path(path)
            except (OSError, RuntimeError):
                same = False
            if not same:
                os.close(descriptor)
                descriptor = None
        old = self.descriptors.pop(path, None)
        if old is not None:
            os.close(old)
        self.descriptors[path] = descriptor
        return descriptor

    def descriptor(self, root):
        """A duplicate of the workspace's pinned descriptor (the caller closes it)."""
        root = str(root)
        with self.lock:
            if not self.allowed(root):
                raise ApiError('That workspace is not on this computer\'s list.', 'WORKSPACE_UNKNOWN')
            descriptor = self.descriptors.get(root)
            if descriptor is None:
                descriptor = self._open(root)
            if descriptor is None:
                raise ApiError('That folder no longer exists on this computer.', 'WORKSPACE_MISSING')
            return os.dup(descriptor)

    def close(self):
        with self.lock:
            for descriptor in self.descriptors.values():
                if descriptor is not None:
                    os.close(descriptor)
            self.descriptors = {}

    # ---- the list

    def _row_by_path(self, path):
        return self.db.execute('SELECT * FROM workspaces WHERE path=?', (path,)).fetchone()

    def _entry(self, row, paths=True):
        path = Path(row['path'])
        entry = {'id': row['id'], 'name': path.name or str(path), 'pinned': bool(row['pinned']), 'used': row['used'],
                 'default': path == self.default,
                 'missing': os.name != 'nt' and self.descriptors.get(row['path']) is None}
        if paths:
            entry['path'] = row['path']
        return entry

    def list(self, paths=False):
        with self.lock:
            rows = self.db.execute('SELECT * FROM workspaces ORDER BY pinned DESC, used IS NULL, used DESC,'
                                   ' added DESC, id').fetchall()
            return [self._entry(row, paths) for row in rows]

    def get(self, workspace_id, paths=True):
        with self.lock:
            row = self.db.execute('SELECT * FROM workspaces WHERE id=?', (str(workspace_id)[:64],)).fetchone()
            if row is None:
                raise ApiError('That workspace is not on this computer\'s list.', 'WORKSPACE_UNKNOWN')
            return self._entry(row, paths)

    def allowed(self, root):
        with self.lock:
            return self._row_by_path(str(root)) is not None

    def by_path(self, root, paths=True):
        """The entry for a workspace path, or None if it is not listed."""
        with self.lock:
            row = self._row_by_path(str(root))
            return self._entry(row, paths) if row is not None else None

    def containing(self, folder):
        """The deepest workspace that holds `folder` (a real path), or None."""
        folder = Path(folder)
        with self.lock:
            roots = [Path(row['path']) for row in self.db.execute('SELECT path FROM workspaces').fetchall()]
        holding = [root for root in roots if _inside(folder, root)]
        return max(holding, key=lambda root: len(root.parts)) if holding else None

    def check(self, text):
        """check_folder with this list's home and data folders (no lock: it reads the disk)."""
        return check_folder(text, home=self.home, data=self.data)

    def add(self, text, checked=None):
        path = checked if checked is not None else self.check(text)
        with self.lock:
            row = self._row_by_path(str(path))
            if row is not None:
                return self._entry(row)
            count = self.db.execute('SELECT COUNT(*) FROM workspaces').fetchone()[0]
            if count >= LIMIT:
                raise ApiError('Aterus keeps at most %d workspaces. Remove one first.' % LIMIT, 'WORKSPACE_LIMIT')
            self.db.execute('INSERT INTO workspaces(id, path, pinned, added, used) VALUES(?,?,0,?,NULL)',
                            (secrets.token_urlsafe(12), str(path), time.time()))
            self.db.commit()
            self._open(str(path))
            return self._entry(self._row_by_path(str(path)))

    def remove(self, workspace_id):
        with self.lock:
            entry = self.get(workspace_id)
            if entry['default']:
                raise ApiError('The folder Aterus started with stays on the list. Choose another one in the '
                               'Aterus app to change it.', 'WORKSPACE_DEFAULT')
            self.db.execute('DELETE FROM workspaces WHERE id=?', (entry['id'],))
            self.db.commit()
            descriptor = self.descriptors.pop(entry['path'], None)
            if descriptor is not None:
                os.close(descriptor)

    def pin(self, workspace_id, pinned):
        with self.lock:
            entry = self.get(workspace_id)
            self.db.execute('UPDATE workspaces SET pinned=? WHERE id=?', (int(bool(pinned)), entry['id']))
            self.db.commit()

    def touch(self, root, now=None):
        with self.lock:
            self.db.execute('UPDATE workspaces SET used=? WHERE path=?', (time.time() if now is None else now, str(root)))
            self.db.commit()
