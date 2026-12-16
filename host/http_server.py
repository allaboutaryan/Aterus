"""Aterus HTTP server: admission control, request deadlines and the central security checks.

Every request passes Handler.dispatch before any route runs. Order matters:
headers, Host, cross-site, Origin, size and type limits, then authentication,
and only then is a POST body read. Routes live in routes.py.
"""
import base64
import gzip
import hashlib
import json
import os
import re
import socket
import threading
import time
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from errors import STATUS_CODES, ApiError, from_os_error, safe_message
from hub import DEVICE_IDLE_LIMIT
from routes import ROUTES, Request, public_paths

PUBLIC = Path(__file__).resolve().parent / 'public'
# style-src keeps 'unsafe-inline' because xterm 6 injects <style> elements for its theme and
# glyph layout (checked in a browser in phase 2b: three <style> nodes under .xterm-screen).
# Scripts stay 'self' only: no inline scripts, no eval, no remote assets.
CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
CONTENT_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.webmanifest': 'application/manifest+json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.txt': 'text/plain; charset=utf-8',
    '.json': 'application/json',
}
# Explicit allowlist of served shell files; there is no directory serving.
SHELL_FILES = (
    'css/tokens.css', 'css/base.css', 'css/components.css', 'css/views.css',
    'js/theme.js', 'js/main.js', 'js/api.js', 'js/dom.js', 'js/store.js', 'js/pwa.js',
    'js/router.js', 'js/attention.js', 'js/preferences.js', 'js/install.js', 'js/keys.js', 'js/status.js', 'js/agent-guide.js', 'js/connection.js', 'js/problems.js', 'js/code-field.js', 'js/install-picture.js', 'js/seal.js', 'js/keystore.js',
    # The signed shell. Absent in a build that was never signed, and then simply not found.
    'shell.json', 'shell-signature.txt', 'js/views/attach.js', 'js/views/auth.js', 'js/views/context.js', 'js/views/create.js', 'js/views/devices.js',
    'js/views/files.js', 'js/views/projects.js', 'js/views/push.js', 'js/views/refs.js', 'js/views/session-actions.js', 'js/views/session-list.js', 'js/views/session-tools.js', 'js/views/settings.js', 'js/views/setup.js', 'js/views/terminal.js', 'js/views/welcome.js', 'js/views/workspace.js',
    'vendor/xterm.js', 'vendor/xterm.css', 'vendor/xterm-LICENSE.txt', 'vendor/NOTICE.txt',
    'manifest.webmanifest', 'sw.js', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png',
)
ASSETS = {'/': 'index.html', **{'/' + name: name for name in SHELL_FILES}}
for _name in ASSETS.values():
    if Path(_name).suffix not in CONTENT_TYPES:
        raise ValueError('Served asset has no explicit content type: ' + _name)
PUBLIC_POST = public_paths('POST')
# Text shell files travel gzipped; images are already compressed.
COMPRESSIBLE = {'.html', '.js', '.css', '.webmanifest', '.svg', '.txt', '.json'}
_SHELL_CACHE = {}
_SHELL_LOCK = threading.Lock()


def accepts_gzip(header):
    """Whether an Accept-Encoding header allows gzip (a q of 0 refuses it)."""
    for part in header.split(','):
        token, _, params = part.strip().partition(';')
        if token.strip().lower() in ('gzip', '*'):
            quality = params.strip().lower()
            return not (quality.startswith('q=') and quality[2:].strip() in ('0', '0.0', '0.00', '0.000'))
    return False


def shell_file(name, encoding):
    """(bytes, ETag) for a listed shell file: read and compressed once per process, so no
    request spends CPU on it. Each encoding has its own tag."""
    key = (name, encoding if Path(name).suffix in COMPRESSIBLE else '')
    with _SHELL_LOCK:
        if key not in _SHELL_CACHE:
            raw = (PUBLIC / name).read_bytes()
            data = gzip.compress(raw, 9, mtime=0) if key[1] else raw
            digest = hashlib.sha256(raw).hexdigest()[:30] + ('01' if key[1] else '00')
            _SHELL_CACHE[key] = (data, '"' + digest + '"')
        return _SHELL_CACHE[key]
SINGLE_HEADERS = ('Host', 'Origin', 'Content-Length', 'Content-Type', 'Cookie', 'Last-Event-ID')
MAX_JSON = 32768
MAX_UPLOAD = 6 * 1024 * 1024


def client_error(error):
    """Map an exception from a handler to a safe {error, code} body."""
    if isinstance(error, ApiError):
        return {'error': str(error)[:250], 'code': error.code}
    if isinstance(error, OSError):
        mapped = from_os_error(error)
        return {'error': str(mapped), 'code': mapped.code}
    if isinstance(error, (json.JSONDecodeError, UnicodeDecodeError)):
        return {'error': 'The request body is not valid JSON.', 'code': 'INVALID_JSON'}
    if isinstance(error, KeyError):
        return {'error': 'A required field is missing.', 'code': 'MISSING_FIELD'}
    if isinstance(error, TypeError):
        return {'error': 'A request field has the wrong type.', 'code': 'BAD_REQUEST'}
    return {'error': str(error)[:250], 'code': 'BAD_REQUEST'}


class Server(ThreadingHTTPServer):
    # How many connections the kernel holds while the accept loop gets to them. The standard
    # library's 5 is far below what one page load asks for: the app is served over HTTP/1.0, so
    # each of its ~45 files opens a connection of its own, and the service worker precaches the
    # same shell. Past the backlog the kernel refuses the connection itself, which reaches the
    # browser as net::ERR_CONNECTION_RESET on whatever file lost -- usually a module, so the page
    # came up empty. This holds connections instead; what may be *served* at once is unchanged,
    # and still bounded below by max_workers and max_client_workers.
    request_queue_size = 128
    max_workers = 32
    max_client_workers = 16
    request_timeout = 30
    # Live output streams are counted apart from request admission: at most 32 request
    # threads plus 16 stream threads. Per device, not per address: tunnel traffic all
    # arrives from 127.0.0.1.
    max_streams = 16
    max_device_streams = 4
    stream_heartbeat = 15
    stream_lifetime = 1800
    write_timeout = 15
    stream_chunk = 65536

    def server_bind(self):
        # The desktop host binds a predictable port (4380). On Windows SO_REUSEADDR would let
        # another process share a port that is already listening, so bind exclusively there.
        if os.name == 'nt':
            self.allow_reuse_address = False
            exclusive = getattr(socket, 'SO_EXCLUSIVEADDRUSE', None)
            if exclusive is not None:
                self.socket.setsockopt(socket.SOL_SOCKET, exclusive, 1)
        super().server_bind()

    def __init__(self, *args, **kwargs):
        self.worker_lock = threading.Lock()
        self.workers = 0
        self.client_workers = {}
        self.deadlines = {}
        self.upload_slot = threading.BoundedSemaphore(1)
        self.streams = 0
        self.device_streams = {}
        self.stream_devices = {}
        self.streams_stopped = threading.Event()
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        client = client_address[0]
        with self.worker_lock:
            admitted = self.workers < self.max_workers and self.client_workers.get(client, 0) < self.max_client_workers
            if admitted:
                self.workers += 1
                self.client_workers[client] = self.client_workers.get(client, 0) + 1
        if not admitted:
            self.refuse(request)
            return
        timer = threading.Timer(self.request_timeout, self.expire_request, (request,))
        timer.daemon = True
        with self.worker_lock:
            self.deadlines[request] = timer
        try:
            timer.start()
            super().process_request(request, client_address)
        except Exception:
            self.release_request(request, client)
            raise

    # Refused connections are answered, not dropped. A connection closed without a word arrives
    # at a browser as net::ERR_CONNECTION_RESET on whatever it was loading -- a module, a
    # stylesheet -- which leaves the page with a hole in it and nothing to say about why.
    REFUSAL = (b'HTTP/1.0 503 Service Unavailable\r\n'
               b'Content-Type: application/json\r\n'
               b'Content-Length: %d\r\n'
               b'Retry-After: 1\r\n'
               b'Cache-Control: no-store\r\n'
               b'X-Content-Type-Options: nosniff\r\n'
               b'Connection: close\r\n\r\n%s')

    def refuse(self, request):
        """Answer 503 and close. Nothing the client sent is parsed, and the accept loop never
        waits: both the discard and the write are non-blocking, so refusing one connection can
        never hold up the connections that were admitted."""
        body = json.dumps({'error': 'Aterus is busy. Try again.', 'code': STATUS_CODES[503]}).encode()
        if hasattr(request, 'setblocking'):
            try:
                request.setblocking(False)
                try:
                    # Whatever already arrived, dropped unread: closing a socket with unread
                    # bytes in it sends a reset, which would throw away the answer just written.
                    request.recv(65536)
                except OSError:
                    pass
                request.send(self.REFUSAL % (len(body), body))
            except OSError:
                pass
        self.shutdown_request(request)

    def expire_request(self, request):
        try:
            request.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def finish_reading(self, request):
        with self.worker_lock:
            timer = self.deadlines.pop(request, None)
        if timer:
            timer.cancel()

    def open_stream(self, request, client, device):
        """Turn an admitted request into a stream, within the stream caps; False when full."""
        with self.worker_lock:
            if self.streams >= self.max_streams or self.device_streams.get(device, 0) >= self.max_device_streams:
                return False
            self.streams += 1
            self.device_streams[device] = self.device_streams.get(device, 0) + 1
            self.stream_devices[request] = device
            # It no longer holds a request slot, so open streams never block API calls.
            self.workers -= 1
            count = self.client_workers[client] - 1
            if count:
                self.client_workers[client] = count
            else:
                del self.client_workers[client]
        return True

    def stop_streams(self):
        self.streams_stopped.set()
        hub = getattr(self, 'hub', None)
        if hub is not None:
            hub.output_changed()

    def server_close(self):
        self.stop_streams()
        super().server_close()

    def release_request(self, request, client):
        self.finish_reading(request)
        with self.worker_lock:
            device = self.stream_devices.pop(request, None)
            if device is not None:
                self.streams -= 1
                count = self.device_streams[device] - 1
                if count:
                    self.device_streams[device] = count
                else:
                    del self.device_streams[device]
                return
            self.workers -= 1
            count = self.client_workers[client] - 1
            if count:
                self.client_workers[client] = count
            else:
                del self.client_workers[client]

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.release_request(request, client_address[0])


class Handler(BaseHTTPRequestHandler):
    server_version = 'Aterus'

    def setup(self):
        if hasattr(self.request, 'settimeout'):
            self.request.settimeout(15)
        super().setup()

    def log_message(self, *_):
        pass  # Avoid logging pairing codes, terminal input or device keys.

    def send_error(self, code, message=None, explain=None):
        # Parser-level rejections (bad headers, unsupported methods) bypass dispatch;
        # route them through reply() so they carry the same security headers.
        self.close_connection = True
        try:
            phrase = HTTPStatus(code).phrase
        except ValueError:
            phrase = 'Error'
        self.reply(code, {'error': phrase})  # reply() adds the status code's fallback code

    @property
    def hub(self):
        return self.server.hub

    def reply(self, status, data, mime='application/json', cookie=None, max_age=DEVICE_IDLE_LIMIT, clear_cookie=False,
              attachment=None):
        if status >= 400 and isinstance(data, dict):
            # Every error has exactly this shape; the code is stable, the message is for people.
            # Defense in depth: text that looks like a local path or raw OS error is replaced.
            private = self.hub.private_paths() if getattr(self.server, 'hub', None) else ()
            data = {'error': safe_message(data.get('error') or '', private) or 'Request failed',
                    'code': data.get('code') or STATUS_CODES.get(status, 'ERROR')}
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        if attachment:
            # A fixed, server-made file name only (letters, digits, dashes and one dot).
            self.send_header('Content-Disposition', 'attachment; filename="%s"' % re.sub(r'[^A-Za-z0-9.-]', '', attachment))
        self.security_headers()
        renew, self.renew = getattr(self, 'renew', None), None
        if clear_cookie:
            # Signed out: the browser drops its copy too, and nothing is renewed.
            cookie, max_age = '', 0
        elif not cookie and renew and status < 400:
            # Sliding sign-in: send the same cookie again, at most once a day (hub.renewal).
            max_age = self.hub.renewal(renew[1])
            cookie = renew[0] if max_age else None
        if cookie or clear_cookie:
            secure = '; Secure' if self.headers.get('Host') in getattr(self.server, 'secure_hosts', {self.server.public_host}) else ''
            self.send_header('Set-Cookie', 'aterus=' + cookie + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=%d' % max_age + secure)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def security_headers(self, cache='no-store'):
        if cache:
            self.send_header('Cache-Control', cache)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', CSP)

    def stream_output(self, sid, offset, device):
        server = self.server
        opened = server.open_stream(self.request, self.client_address[0], device['hash'])
        self.close_connection = True
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('X-Accel-Buffering', 'no')
        self.security_headers()
        self.end_headers()
        if not opened:
            # Too many live views: say so inside the stream (EventSource cannot read a status code),
            # then close. This request never held a stream slot; the page polls instead.
            try:
                self.wfile.write(b'event: limit\ndata: {"code": "STREAM_LIMIT"}\n\n')
                self.wfile.flush()
            except OSError:
                pass
            return
        try:
            # A client that stops reading fills these buffers; then a write times out and the
            # stream ends. Heartbeats make sure there is always something to write.
            self.request.settimeout(server.write_timeout)
            try:
                self.request.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, server.stream_chunk)
            except OSError:
                pass
            self.send_events(sid, offset)
        except OSError:
            pass  # The client left, stalled or was cut off.
        except Exception as error:  # noqa: BLE001 - headers are sent: close, never write a second response
            self.log_error('live output stream closed after %s', type(error).__name__)

    def send_events(self, sid, offset):
        server, hub = self.server, self.hub
        log = hub.data / (sid + '.log')
        started = time.monotonic()
        beat = started
        state = None
        problem = None   # the first check is always sent, so a reconnected page clears an old notice
        checked = None   # (log size, state) at the last problem check: read the log only on change

        def send(text):
            self.wfile.write(text.encode())
            self.wfile.flush()

        def size():
            try:
                return log.stat().st_size
            except FileNotFoundError:
                return 0

        def stopped():
            return server.streams_stopped.is_set() or hub.closing

        def over():
            return stopped() or time.monotonic() - started >= server.stream_lifetime

        def signed_out():
            # Read-only check: an open stream is not activity and never extends the device's life.
            if self.identity(touch=False):
                return False
            send('event: signed-out\ndata: {}\n\n')
            return True

        send('retry: 3000\n\n')
        while not over():
            try:
                session = hub.session(sid)
            except ValueError:
                # Gone or outside the workspace: say it ended, so the page does not keep retrying.
                send('event: end\ndata: {}\n\n')
                return
            end = size()
            if end < offset:
                send('event: end\ndata: {}\n\n')  # logs only grow; never spin on a shorter one
                return
            while offset < end:
                # A long backlog still honours stop, lifetime and revocation between chunks.
                if over():
                    return
                if time.monotonic() >= beat:
                    if signed_out():
                        return
                    beat = time.monotonic() + server.stream_heartbeat
                with open(log, 'rb') as stream:
                    stream.seek(offset)
                    chunk = stream.read(min(server.stream_chunk, end - offset))
                if not chunk:
                    send('event: end\ndata: {}\n\n')
                    return
                offset += len(chunk)
                send('id: %d\nevent: output\ndata: %s\n\n' % (offset, base64.b64encode(chunk).decode()))
            if session['state'] != state:
                state = session['state']
                send('event: state\ndata: %s\n\n' % json.dumps({'state': state}))
            if (end, state) != checked:
                checked = (end, state)
                try:
                    found = hub.problem(sid)  # a fixed code, or '' once the problem is gone
                except ValueError:
                    send('event: end\ndata: {}\n\n')
                    return
                if found != problem:
                    problem = found
                    send('event: problem\ndata: %s\n\n' % json.dumps({'code': problem}))
            if state not in ('running', 'stopping'):
                if offset >= size():
                    send('event: end\ndata: {}\n\n')
                    return
                continue
            now = time.monotonic()
            if now >= beat:
                if signed_out():
                    return
                send('event: ping\ndata: {}\n\n')
                beat = now + server.stream_heartbeat
            with hub.output_signal:
                if not stopped() and size() <= offset:
                    hub.output_signal.wait(max(.01, min(beat, started + server.stream_lifetime) - time.monotonic()))

    def identity(self, touch=True):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get('Cookie', ''))
            if 'aterus' not in cookie:
                return None
            token = cookie['aterus'].value
            device = self.hub.device(token, touch=touch)
            if device and touch:
                self.renew = (token, device)
            return device
        except Exception:
            return None

    def do_GET(self):
        self.dispatch()

    def do_POST(self):
        self.dispatch()

    def dispatch(self):
        self.renew = None
        for header in SINGLE_HEADERS:
            if len(self.headers.get_all(header, [])) > 1:
                return self.reply(400, {'error': 'Duplicate request header', 'code': 'DUPLICATE_HEADER'})
        host = self.headers.get('Host', '')
        if host not in self.server.hosts:
            return self.reply(403, {'error': 'Unrecognized host', 'code': 'HOST_REJECTED'})
        path = urlparse(self.path).path
        if self.headers.get('Sec-Fetch-Site') == 'cross-site' and (path.startswith('/api/') or self.command != 'GET'):
            return self.reply(403, {'error': 'Cross-site requests are not allowed', 'code': 'CROSS_SITE'})
        if self.command == 'POST' and self.headers.get('Origin') not in self.server.origins:
            return self.reply(403, {'error': 'Origin check failed', 'code': 'ORIGIN_REJECTED'})
        if self.command == 'POST' and not path.startswith('/api/'):
            return self.reply(404, {'error': 'Not found', 'code': 'NOT_FOUND'})
        device = None
        upload_slot = None
        try:
            body = {}
            if self.command == 'POST':
                try:
                    length = int(self.headers.get('Content-Length', 0))
                except ValueError:
                    raise ApiError('Invalid Content-Length header') from None
                if not 0 < length <= (MAX_UPLOAD if path == '/api/upload' else MAX_JSON):
                    return self.reply(413, {'error': 'Invalid request size', 'code': 'TOO_LARGE' if length > 0 else 'INVALID_SIZE'})
                if self.headers.get('Transfer-Encoding'):
                    raise ApiError('Transfer encoding is not supported', 'TRANSFER_ENCODING')
                if self.headers.get('Content-Type', '').split(';')[0].strip() != 'application/json':
                    raise ApiError('Expected application/json', 'UNSUPPORTED_MEDIA_TYPE')
                # Authenticate before reading the body: strangers cannot make us buffer it.
                if path not in PUBLIC_POST:
                    device = self.identity()
                    if not device:
                        return self.reply(401, {'error': 'Pair this device to continue', 'code': 'UNPAIRED'})
                if length > MAX_JSON:
                    slot = self.server.upload_slot
                    if not slot.acquire(blocking=False):
                        return self.reply(503, {'error': 'Another upload is in progress. Try again shortly.', 'code': 'BUSY'})
                    upload_slot = slot
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError('Expected an object')
            if hasattr(self.server, 'finish_reading'):
                self.server.finish_reading(self.request)
            if self.command == 'POST' and path in PUBLIC_POST:
                return ROUTES[('POST', path)].handler(self, Request({}, body, None, path))
            if not path.startswith('/api/'):
                return self.asset(path)
            device = device or self.identity()
            if not device:
                return self.reply(401, {'error': 'Pair this device to continue', 'code': 'UNPAIRED'})
            if self.command == 'GET':
                return self.get_api(path, device)
            return self.post_api(path, body, device)
        except (ValueError, TypeError, KeyError, OSError) as error:
            self.reply(400, client_error(error))
        except Exception:
            self.reply(500, {'error': 'Internal error. Check the local service.', 'code': 'INTERNAL'})
        finally:
            if upload_slot:
                upload_slot.release()

    def asset(self, path):
        name = ASSETS.get(path) if self.command == 'GET' else None
        if not name:
            return self.reply(404, {'error': 'Not found', 'code': 'NOT_FOUND'})
        mime = CONTENT_TYPES[Path(name).suffix]
        # Only text files are compressed; an image is sent as it is, whatever the browser accepts.
        compress = Path(name).suffix in COMPRESSIBLE and accepts_gzip(self.headers.get('Accept-Encoding', ''))
        encoding = 'gzip' if compress else ''
        try:
            data, etag = shell_file(name, encoding)
        except FileNotFoundError:
            return self.reply(404, {'error': 'Not found', 'code': 'NOT_FOUND'})
        # Public shell only: the browser checks back each time (no-cache) and gets 304 when
        # nothing changed. No cookie is ever set on these responses.
        status = 304 if etag in [tag.strip() for tag in self.headers.get('If-None-Match', '').split(',')] else 200
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('ETag', etag)
        self.send_header('Vary', 'Accept-Encoding')
        if encoding and status == 200:
            self.send_header('Content-Encoding', encoding)
        self.send_header('Content-Length', str(len(data) if status == 200 else 0))
        self.security_headers(cache=None)
        self.end_headers()
        if status == 200:
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def route(self, method, path, body, device):
        entry = ROUTES.get((method, path))
        if entry is None or entry.access == 'public':
            return self.reply(404, {'error': 'Not found', 'code': 'NOT_FOUND'})
        if entry.access == 'owner' and not device['owner']:
            return self.reply(403, {'error': entry.denied, 'code': 'OWNER_ONLY'})
        return entry.handler(self, Request(parse_qs(urlparse(self.path).query), body, device, path))

    def get_api(self, path, device):
        return self.route('GET', path, {}, device)

    def post_api(self, path, body, device):
        return self.route('POST', path, body, device)


def create_server(hub, port, public_url=''):
    public = urlparse(public_url)
    if public_url and (public.scheme != 'https' or not public.netloc or public.path not in ('', '/') or public.query or public.fragment or public.username is not None or public.password is not None):
        raise ValueError('Public URL must be an HTTPS origin')
    server = Server(('127.0.0.1', port), Handler)
    server.hub = hub
    actual = server.server_address[1]
    server.public_host = public.netloc
    server.manual_origin = public_url.rstrip('/')
    server.managed_origin = ''
    server.secure_hosts = {public.netloc} if public.netloc else set()
    server.hosts = {'127.0.0.1:' + str(actual), 'localhost:' + str(actual)}
    server.local_hosts = set(server.hosts)
    server.origins = {'http://' + host for host in server.hosts}
    if public_url:
        server.hosts.add(public.netloc)
        server.origins.add('https://' + public.netloc)
    baseline_hosts=set(server.hosts)
    baseline_origins=set(server.origins)
    def temporary_origin(origin):
        # Tiny callback; never acquire Hub's process/database lock here.
        server.managed_origin=origin
        host=urlparse(origin).netloc if origin else ''
        server.hosts=baseline_hosts | ({host} if host else set())
        server.origins=baseline_origins | ({origin} if origin else set())
        server.secure_hosts=({public.netloc} if public.netloc else set()) | ({host} if host else set())
        hub.pair_gate.reset()
    # Push alerts go only to page addresses this server still answers on (a tunnel's address changes).
    hub.current_origins = lambda: set(server.origins)
    from connectivity import QuickTunnel
    hub.connection=QuickTunnel(actual,temporary_origin)
    return server
