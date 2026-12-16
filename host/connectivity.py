"""Explicit, optional Quick Tunnel lifecycle; never installs or changes accounts.

Official command/limits: https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
Flags: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/run-parameters/
The callback manages ONLY Aterus's temporary origin, never manual origins.
"""
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import queue
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import threading
import time
from urllib.parse import urlparse, urlsplit

from errors import ApiError


CONNECTOR_ROOT = Path(__file__).resolve().parent
INSTALL_URL = 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/'
QUICK_ORIGIN = re.compile(r'https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com\Z')
URL_TOKEN = re.compile(r'https://[^\s"<>|]+')

# cloudflared prints its address the moment the edge accepts the tunnel, but the name is not in
# public DNS yet: measured once at 85 s between "ready" and the first successful lookup, and
# trycloudflare's SOA negative TTL is 60 s, so a phone that is shown the address too early
# caches the failure and keeps failing for up to a minute per retry. The address is not offered
# to anybody until a request sent to it over the public internet comes back to this computer.
VERIFY_TIMEOUT = 150
VERIFY_INTERVAL = 2
VERIFY_REQUEST_TIMEOUT = 8
# More than one address for the name: a quick tunnel answers on any of them.
ADDRESS_TRIES = 3
VERIFYING_MESSAGE = ('Getting your phone address ready. The address exists but the internet has not '
                     'learned it yet; this can take a minute.')
READY_MESSAGE = ('Cloudflare is connected and this computer answered on the public address. '
                 'Open it on your phone and pair it. Phone access has not been verified.')
UNREACHABLE_MESSAGE = ('The phone address did not start answering within ' + str(VERIFY_TIMEOUT) +
                       ' seconds. Stop phone access and start it again to get a new address.')
# Reaching the address from the internet and a phone being able to find it are two questions.
# A device on this network resolves names the way this computer does, so once the address
# answers, this computer is asked to resolve it once -- and not one moment before that, because
# a miss is cached for the zone's negative TTL (60 s here) and a phone on this Wi-Fi would
# inherit it. That is the fault being fixed; asking early would cause it. A miss is therefore
# never re-asked inside that TTL either: there is nothing new to learn until it expires.
LOCAL_RETRY_AFTER_MISS = 65
# Where nothing answers a direct question -- a network that blocks outgoing DNS -- this
# computer's own resolver is the only thing left to ask, and asking it is the very thing that
# caches a miss. So it is left alone for this long first, by which time a name that is coming
# has usually arrived.
BLOCKED_GRACE = 20


# Asked directly, over UDP, instead of through this computer's own resolver. The first lookup
# of a brand-new trycloudflare name is a miss, and a resolver caches that miss for the length of
# the zone's negative TTL -- 60 s here -- so asking locally once at the start is enough to hold
# every later question, the HTTPS check included, behind a stale "no such name" for a minute.
# These are the resolvers a phone on mobile data is most likely to be using anyway.
DNS_SERVERS = ('1.1.1.1', '8.8.8.8')
DNS_TIMEOUT = 2
DNS_PORT = 53
# Hard limits on anything read off the wire, so a hostile or broken answer costs a fixed amount
# of work: one datagram, a bounded number of records, a bounded number of labels in a name. The
# only thing taken out of a reply is IPv4 addresses, and names are never followed into a pointer.
MAX_REPLY = 4096
MAX_RECORDS = 16
MAX_LABELS = 128


def dns_question(name):
    """The question section of an A query for one name, and nothing else."""
    labels = [label for label in name.split('.') if label]
    # 253 characters is the whole name, which also caps the number of labels well under
    # MAX_LABELS: the cap there is for names read out of a reply, which nobody here wrote.
    if not labels or len(name) > 253:
        raise ValueError('Not a hostname')
    if any(len(label) > 63 or not label.isascii() for label in labels):
        raise ValueError('Not a hostname')
    encoded = b''.join(bytes([len(label)]) + label.encode('ascii') for label in labels)
    return encoded + b'\x00' + b'\x00\x01' + b'\x00\x01'  # type A, class IN


def locally_resolvable(name):
    """Whether this computer can resolve the name, cache and all -- which is what a phone on
    this network will be able to do. Asked only after the address has answered on the internet.
    """
    try:
        socket.getaddrinfo(name, 443, type=socket.SOCK_STREAM)
        return True
    except OSError:
        return False


def _skip_name(packet, offset):
    """Past one name in a reply, compressed or not. A pointer is the end of a name: it is never
    followed, so compression depth is zero and a pointer loop cannot be built out of a reply.
    """
    for _ in range(MAX_LABELS):
        if offset >= len(packet):
            raise ValueError('Truncated name')
        length = packet[offset]
        if not length:
            return offset + 1
        if length & 0xc0 == 0xc0:
            return offset + 2
        offset += 1 + length
    raise ValueError('Too many labels')


def answer_addresses(packet, question):
    """The IPv4 addresses in a reply's answer section, and nothing else from it."""
    if len(packet) > MAX_REPLY:
        raise ValueError('Reply too long')
    offset = 12 + len(question)
    found = []
    for _ in range(min(int.from_bytes(packet[6:8], 'big'), MAX_RECORDS)):
        offset = _skip_name(packet, offset)
        if offset + 10 > len(packet):
            raise ValueError('Truncated record')
        kind = int.from_bytes(packet[offset:offset + 2], 'big')
        klass = int.from_bytes(packet[offset + 2:offset + 4], 'big')
        length = int.from_bytes(packet[offset + 8:offset + 10], 'big')
        offset += 10
        if offset + length > len(packet):
            raise ValueError('Truncated data')
        if kind == 1 and klass == 1 and length == 4:
            found.append('.'.join(str(byte) for byte in packet[offset:offset + length]))
        offset += length
    return found


def public_addresses(name, servers=DNS_SERVERS, timeout=DNS_TIMEOUT):
    """The addresses a public resolver has for this name: a list, empty when a resolver answers
    that it has none, and None when none of them answered at all (a managed network often blocks
    outgoing DNS). Only a reply from the address asked, carrying the same id and the same
    question, is read; anything else is ignored.
    """
    try:
        question = dns_question(name)
    except (ValueError, UnicodeEncodeError):
        return []
    answered = False
    for server in servers:
        ident = secrets.token_bytes(2)
        # One standard recursive query, one question, no additional records.
        query = ident + b'\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00' + question
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.settimeout(timeout)
                sock.sendto(query, (server, DNS_PORT))
                deadline = time.monotonic() + timeout
                while time.monotonic() < deadline:
                    reply, source = sock.recvfrom(MAX_REPLY)
                    if source[0] != server or len(reply) < 12 or reply[:2] != ident:
                        continue
                    if reply[12:12 + len(question)] != question:
                        continue
                    answered = True
                    if reply[3] & 0x0f:
                        break
                    try:
                        found = answer_addresses(reply, question)
                    except ValueError:
                        break
                    if found:
                        return found
                    break
        except OSError:
            continue
    return [] if answered else None


def _trace(started, lookup, result):
    """One line per attempt when ATERUS_VERIFY_TRACE is set: how long since the check began,
    what the lookup said and what the request did. No address, no token, no path."""
    if os.environ.get('ATERUS_VERIFY_TRACE'):
        print('verify +%.1fs %s %s' % (time.monotonic() - started, lookup, result), flush=True)


class _DirectHTTPS(http.client.HTTPSConnection):
    """An HTTPS request to a known address, presenting and verifying a given hostname.

    The address comes from a public resolver, never from this computer's own: on a brand-new
    trycloudflare name the local resolver can lag the public ones by more than a minute, and
    measured here each lookup it got wrong cost about eighteen seconds. The certificate is still
    checked against the hostname, so connecting straight to the address proves no less than
    before; and http.client follows no redirect, so an answer from somewhere else is not an
    answer at all.
    """

    def __init__(self, hostname, address, timeout, context):
        super().__init__(hostname, 443, timeout=timeout, context=context)
        self.address = address

    def connect(self):
        self.sock = self._context.wrap_socket(
            socket.create_connection((self.address, 443), self.timeout), server_hostname=self.host)


def _ask_proof(host, address, nonce, expected, timeout):
    """One request to one address: True only for a 200 carrying this computer's own proof."""
    connection = None
    try:
        connection = _DirectHTTPS(host, address, timeout, ssl.create_default_context())
        connection.request('POST', '/api/origin-check', body=json.dumps({'nonce': nonce}).encode(),
                           # The exact shape the server demands of a public POST, and no more.
                           headers={'Host': host, 'Origin': 'https://' + host,
                                    'Content-Type': 'application/json', 'Accept': 'application/json',
                                    'User-Agent': 'Aterus', 'Connection': 'close'})
        response = connection.getresponse()
        if response.status != 200:
            return False
        body = json.loads(response.read(4096).decode('utf-8', errors='replace'))
        return hmac.compare_digest(str(body.get('proof', '')), expected)
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        if connection is not None:
            try:
                connection.close()
            except OSError:
                pass


def verify_public_origin(origin, nonce, secret, timeout, should_stop):
    """True once a public resolver has the address AND this computer answers its own proof there.

    The reply has to carry HMAC(secret, nonce), which only the process that started this tunnel
    can produce, so a stale tunnel, a parked name or anybody else's server cannot pass for us.
    Nothing is sent but the nonce, and nothing is read but the proof.
    """
    host = urlparse(origin).netloc
    if not host or origin != 'https://' + host:
        return False
    expected = hmac.new(secret, nonce.encode(), hashlib.sha256).hexdigest()
    deadline = time.monotonic() + max(1.0, float(timeout))
    started = time.monotonic()
    while not should_stop():
        if time.monotonic() >= deadline:
            return False
        found = public_addresses(host)
        if found is None:
            # Nothing answered, so outgoing DNS is blocked here and this computer's own resolver
            # is all that is left. Its answer is used as it is, cached miss included -- but not
            # for the first few rounds, so a name still on its way is not cached as missing.
            if time.monotonic() - started < BLOCKED_GRACE:
                _trace(started, 'blocked', 'waiting')
                time.sleep(VERIFY_INTERVAL)
                continue
            if _ask_proof(host, host, nonce, expected, VERIFY_REQUEST_TIMEOUT):
                _trace(started, 'blocked', 'answered')
                return True
            _trace(started, 'blocked', 'no-answer')
        elif not found:
            _trace(started, 'public-dns', 'unresolved')
        else:
            for address in found[:ADDRESS_TRIES]:
                if _ask_proof(host, address, nonce, expected, VERIFY_REQUEST_TIMEOUT):
                    _trace(started, 'resolved', 'answered')
                    return True
            _trace(started, 'resolved', 'no-answer')
        time.sleep(VERIFY_INTERVAL)
    return False


RELAY_LIMIT = 200


def relay_origin(value):
    """The address of a relay Worker: an HTTPS origin, and nothing else after the host name.

    Empty means no relay, which is the default and leaves the quick tunnel as the only way in.
    Nothing here starts a connection; it only decides what may be stored.
    """
    text = str(value or '').strip()
    if not text:
        return ''
    refuse = ApiError('Enter the https:// address of your Worker, with nothing after the host name.',
                      'RELAY_ADDRESS_INVALID')
    if len(text) > RELAY_LIMIT:
        raise refuse
    parts = urlsplit(text)
    if (parts.scheme != 'https' or not parts.hostname or parts.username or parts.password
            or parts.query or parts.fragment or parts.path not in ('', '/')):
        raise refuse
    host = parts.hostname.lower()
    if host in ('localhost', '127.0.0.1', '::1') or host.endswith('.local'):
        # A phone's idea of localhost is the phone. An address only this computer can reach is
        # not a relay, and storing it would look like it worked.
        raise ApiError('A phone cannot reach an address on this computer. Use the address Cloudflare gave your Worker.',
                       'RELAY_ADDRESS_INVALID')
    return 'https://' + parts.netloc.lower()


def connector_executable():
    """Prefer an installed native connector, then Aterus's private bundled binary."""
    installed = shutil.which('cloudflared')
    if installed and Path(installed).suffix.lower() not in ('.cmd', '.bat', '.ps1'):
        return installed
    filename = 'cloudflared.exe' if os.name == 'nt' else 'cloudflared'
    bundled = CONNECTOR_ROOT / 'vendor' / 'bin' / filename
    if bundled.is_file() and os.access(bundled, os.X_OK):
        return str(bundled)
    return None


def reported_origin(line):
    """Accept an exact HTTPS DNS origin, never URL prefixes, paths or credentials."""
    for token in URL_TOKEN.findall(line):
        if QUICK_ORIGIN.fullmatch(token):
            return token
    return ''


class QuickTunnel:
    def __init__(self, port, on_origin, *, startup_timeout=45, stop_timeout=3,
                 verify_timeout=VERIFY_TIMEOUT, verify=None):
        if type(port) is not int or not 1 <= port <= 65535:
            raise ValueError('Expected the active loopback server port')
        if not callable(on_origin):
            raise ValueError('Expected an origin callback')
        self.port = port
        self.on_origin = on_origin
        self.startup_timeout = max(.05, float(startup_timeout))
        self.stop_timeout = max(.05, float(stop_timeout))
        self.verify_timeout = max(.05, float(verify_timeout))
        # Replaced in tests, which never reach the network.
        self.verify = verify if verify is not None else verify_public_origin
        self.look_up = locally_resolvable
        self._check = None
        self._local = ''
        self._lock = threading.RLock()
        self._lifecycle = threading.RLock()
        self._process = None
        self._generation = 0
        self._cancel = None
        self._origin = ''
        self._state = 'stopped'
        self._message = 'Secure phone connection is stopped.'
        self._code = ''

    @property
    def enabled(self):
        with self._lock:
            return self._state in ('starting', 'verifying', 'ready')

    def answer_check(self, nonce):
        """The proof the pending verification asked for, or '' when there is nothing to answer.

        Public, so it has to give nothing away: without the exact nonce it is a 404, and the
        proof it returns is an HMAC of that nonce under a secret that never leaves this process.
        """
        with self._lock:
            pending = self._check
        if not pending or not isinstance(nonce, str) or not nonce:
            return ''
        expected, secret = pending
        if not hmac.compare_digest(nonce, expected):
            return ''
        return hmac.new(secret, expected.encode(), hashlib.sha256).hexdigest()

    def status(self):
        with self._lock:
            return {'state': self._state, 'origin': self._origin, 'enabled': self.enabled,
                    'installed': bool(connector_executable()), 'message': self._message, 'code': self._code,
                    'install_url': INSTALL_URL, 'temporary': True,
                    # 'pending' means the address answers from the internet but this computer
                    # cannot resolve it yet, so a phone on this network may not find it either.
                    'local_dns': self._local,
                    'phone_verified': False}

    def _forget_check(self):
        # Called under _lock. A check nobody is waiting for must not stay answerable.
        self._check = None

    def _clear_origin(self):
        # Called under _lock. A stopped unused manager must not clear manual config.
        if self._origin:
            self._origin = ''
            try:
                self.on_origin('')
            except Exception:
                return False
        return True

    def start(self):
        """Caller must obtain explicit user intent before exposing the service."""
        with self._lifecycle, self._lock:
            if self._state in ('starting', 'ready'):
                return self.status()
            if self._process is not None and self._process.poll() is None:
                self._state = 'failed'
                self._message = 'The previous connector is still running. Stop it before retrying.'
                self._code = 'TUNNEL_ALREADY_RUNNING'
                return self.status()
            executable = connector_executable()
            if not executable:
                self._state = 'failed'
                self._message = 'The bundled connector is missing or not executable. Reinstall the complete Aterus package, or install cloudflared from the official download page and retry.'
                self._code = 'TUNNEL_CONNECTOR_MISSING'
                return self.status()
            # Quick Tunnels do not require account config. Preserve existing files
            # rather than renaming/deleting a user's configured tunnels.
            config_roots = [Path.home() / '.cloudflared', Path('/etc/cloudflared'), Path('/usr/local/etc/cloudflared')]
            if any((root / name).is_file() for root in config_roots for name in ('config.yml', 'config.yaml')):
                self._state = 'failed'
                self._message = 'Existing cloudflared configuration detected. Use a separately configured tunnel; Aterus will not modify your configuration.'
                self._code = 'TUNNEL_CONFIG_CONFLICT'
                return self.status()
            if not self._clear_origin():
                self._state = 'failed'
                self._message = 'Could not revoke the previous origin. Restart Aterus before retrying.'
                self._code = 'TUNNEL_REVOKE_FAILED'
                return self.status()
            self._generation += 1
            generation = self._generation
            self._local = ''
            self._forget_check()
            self._cancel = threading.Event()
            cancel = self._cancel
            self._state = 'starting'
            self._message = 'Requesting a temporary HTTPS address and waiting for Cloudflare to connect.'
            self._code = ''
            environment = {key: value for key, value in os.environ.items()
                           if not key.startswith(('TUNNEL_', 'CLOUDFLARE_', 'CF_TUNNEL_'))}
            environment['NO_AUTOUPDATE'] = 'true'
            options = {'stdin': subprocess.DEVNULL, 'stdout': subprocess.PIPE,
                       'stderr': subprocess.STDOUT, 'env': environment, 'shell': False}
            if os.name == 'nt':
                options['creationflags'] = subprocess.CREATE_NO_WINDOW
            else:
                options['start_new_session'] = True
            try:
                process = subprocess.Popen([executable, 'tunnel', '--no-autoupdate', '--url',
                                            'http://127.0.0.1:' + str(self.port)], **options)
            except OSError:
                self._state = 'failed'
                self._message = 'Could not start cloudflared. Check the installed executable and retry.'
                self._code = 'TUNNEL_START_FAILED'
                return self.status()
            self._process = process
            threading.Thread(target=self._monitor, args=(process, generation, cancel), daemon=True).start()
            return self.status()

    def _terminate(self, process):
        """Only signal the owned Popen handle; never kill by discovered PID/name."""
        try:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=self.stop_timeout)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=self.stop_timeout)
            return process.poll() is not None
        except (OSError, subprocess.TimeoutExpired):
            return process.poll() is not None

    def _fail(self, process, generation, cancel, code, message):
        with self._lock:
            if generation != self._generation:
                return
            cancel.set()
            self._forget_check()
            revoked = self._clear_origin()
            self._state = 'failed'
            self._message = message if revoked else 'Could not revoke the temporary origin safely. Restart Aterus before retrying.'
            self._code = code if revoked else 'TUNNEL_REVOKE_FAILED'
        self._terminate(process)

    def _monitor(self, process, generation, cancel):
        events = queue.Queue(maxsize=32)
        reader_done = threading.Event()

        def send(event):
            while not cancel.is_set():
                try:
                    events.put(event, timeout=.05)
                    return
                except queue.Full:
                    continue

        def drain():
            pending = b''
            dropping = False
            try:
                stream = process.stdout
                read = getattr(stream, 'read1', stream.read)
                while not cancel.is_set():
                    block = read(4096)
                    if not block:
                        break
                    for piece in block.splitlines(keepends=True):
                        if not dropping:
                            pending += piece
                            if len(pending) > 8192:
                                pending = b''
                                dropping = True
                        if piece.endswith((b'\n', b'\r')):
                            if not dropping:
                                line = pending.decode('utf-8', errors='replace')
                                origin = reported_origin(line)
                                if origin:
                                    send(('origin', origin))
                                if 'Registered tunnel connection' in line:
                                    send(('connected', ''))
                            pending = b''
                            dropping = False
                # A final short line without a newline may contain the banner URL.
                if pending and not dropping:
                    origin = reported_origin(pending.decode('utf-8', errors='replace'))
                    if origin:
                        send(('origin', origin))
            except (OSError, ValueError):
                pass
            finally:
                reader_done.set()
                try:
                    process.stdout.close()
                except OSError:
                    pass

        reader = threading.Thread(target=drain, daemon=True)
        reader.start()
        candidate = ''
        connected = False
        verified = False
        local_at = 0.0
        ready_at = 0.0
        deadline = time.monotonic() + self.startup_timeout
        try:
            while not cancel.is_set():
                # The address answers from the internet, but this computer could not resolve it
                # yet. Ask again when the miss it cached has had time to expire, and drop the
                # warning the moment it resolves. Nothing here blocks the watch on the process.
                if local_at and time.monotonic() >= local_at:
                    try:
                        resolved = self.look_up(candidate.split('//', 1)[-1])
                    except Exception:
                        # The connection is fine; only this extra question failed.
                        resolved = False
                    _trace(ready_at, 'this-computer', 'resolved' if resolved else 'unresolved')
                    with self._lock:
                        if generation != self._generation or cancel.is_set():
                            return
                        self._local = 'ok' if resolved else 'pending'
                        local_at = 0.0 if resolved else time.monotonic() + LOCAL_RETRY_AFTER_MISS
                if process.poll() is not None:
                    self._fail(process, generation, cancel, 'TUNNEL_ENDED', 'Cloudflare connection ended. Start a new connection to get a new address.')
                    return
                if not verified and time.monotonic() >= deadline and not (candidate and connected):
                    self._fail(process, generation, cancel, 'TUNNEL_TIMEOUT', 'Cloudflare did not connect before the timeout. Check network access and retry.')
                    return
                try:
                    kind, value = events.get(timeout=.05)
                except queue.Empty:
                    if reader_done.is_set():
                        self._fail(process, generation, cancel, 'TUNNEL_SILENT', 'Cloudflare stopped reporting its connection. Retry after checking the installed CLI and network.')
                        return
                    continue
                if kind == 'origin':
                    if candidate and candidate != value:
                        self._fail(process, generation, cancel, 'TUNNEL_CONFLICTING_ADDRESS', 'Cloudflare reported conflicting addresses. Connection stopped; retry.')
                        return
                    candidate = value
                elif kind == 'connected':
                    connected = True
                if candidate and connected and not verified:
                    # The origin is registered first: the check below is a real request from the
                    # internet to this server, and the server answers only on addresses it knows.
                    with self._lock:
                        if generation != self._generation or cancel.is_set():
                            return
                        if not self._origin:
                            self._origin = candidate
                            self.on_origin(candidate)
                        nonce = secrets.token_hex(16)
                        secret = secrets.token_bytes(32)
                        self._check = (nonce, secret)
                        self._state = 'verifying'
                        self._message = VERIFYING_MESSAGE
                        self._code = ''
                    stop_waiting = lambda: cancel.is_set() or process.poll() is not None
                    try:
                        reached = bool(self.verify(candidate, nonce, secret, self.verify_timeout, stop_waiting))
                    except Exception:
                        reached = False
                    with self._lock:
                        self._forget_check()
                        if generation != self._generation or cancel.is_set():
                            return
                        if reached:
                            verified = True
                            ready_at = time.monotonic()
                            # Only now is this computer asked to resolve the name: the address
                            # has already answered, so what it gets back will be the real answer
                            # and not a miss that a phone on this Wi-Fi would then inherit.
                            self._local = 'pending'
                            local_at = ready_at
                            self._state = 'ready'
                            self._message = READY_MESSAGE
                            self._code = ''
                    if not reached:
                        if process.poll() is not None:
                            self._fail(process, generation, cancel, 'TUNNEL_ENDED', 'Cloudflare connection ended. Start a new connection to get a new address.')
                        else:
                            self._fail(process, generation, cancel, 'TUNNEL_UNREACHABLE', UNREACHABLE_MESSAGE)
                        return
        except Exception:
            self._fail(process, generation, cancel, 'TUNNEL_ORIGIN_FAILED', 'Could not enable the temporary origin safely. Connection stopped.')
        finally:
            reader.join(timeout=.2)

    def stop(self):
        with self._lifecycle:
            with self._lock:
                self._generation += 1
                if self._cancel is not None:
                    self._cancel.set()
                self._forget_check()
                revoked = self._clear_origin()
                process = self._process
                self._state = 'stopped' if revoked else 'failed'
                self._message = ('Secure phone connection is stopped. Its previous address is no longer trusted.' if revoked
                                 else 'Could not revoke the temporary origin safely. Restart Aterus before retrying.')
                self._code = '' if revoked else 'TUNNEL_REVOKE_FAILED'
            if process is not None and not self._terminate(process):
                with self._lock:
                    self._state = 'failed'
                    self._message = 'The temporary origin was revoked, but the connector did not stop. Close this Aterus process before retrying.'
                    self._code = 'TUNNEL_STOP_FAILED'
            return self.status()
