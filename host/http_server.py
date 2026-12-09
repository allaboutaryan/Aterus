"""Aterus HTTP server: admission control, request deadlines and the central security checks.

Every request passes Handler.dispatch before any route runs. Order matters:
headers, Host, cross-site, Origin, size and type limits, then authentication,
and only then is a POST body read. Routes live in routes.py.
"""
import json
import os
import socket
import threading
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from errors import STATUS_CODES, ApiError, from_os_error, safe_message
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
}
# Explicit allowlist of served shell files; there is no directory serving.
SHELL_FILES = (
    'css/tokens.css', 'css/base.css', 'css/components.css', 'css/views.css',
    'js/theme.js', 'js/main.js', 'js/api.js', 'js/dom.js', 'js/store.js', 'js/pwa.js',
    'js/router.js', 'js/preferences.js', 'js/status.js', 'js/agent-guide.js', 'js/views/attach.js', 'js/views/auth.js', 'js/views/create.js', 'js/views/devices.js',
    'js/views/files.js', 'js/views/settings.js', 'js/views/terminal.js', 'js/views/welcome.js', 'js/views/workspace.js',
    'vendor/xterm.js', 'vendor/xterm.css', 'vendor/xterm-LICENSE.txt', 'vendor/NOTICE.txt',
    'manifest.webmanifest', 'sw.js', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png',
)
ASSETS = {'/': 'index.html', **{'/' + name: name for name in SHELL_FILES}}
for _name in ASSETS.values():
    if Path(_name).suffix not in CONTENT_TYPES:
        raise ValueError('Served asset has no explicit content type: ' + _name)
PUBLIC_POST = public_paths('POST')
SINGLE_HEADERS = ('Host', 'Origin', 'Content-Length', 'Content-Type', 'Cookie')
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
    max_workers = 32
    max_client_workers = 16
    request_timeout = 30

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
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        client = client_address[0]
        with self.worker_lock:
            admitted = self.workers < self.max_workers and self.client_workers.get(client, 0) < self.max_client_workers
            if admitted:
                self.workers += 1
                self.client_workers[client] = self.client_workers.get(client, 0) + 1
        if not admitted:
            self.shutdown_request(request)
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

    def release_request(self, request, client):
        self.finish_reading(request)
        with self.worker_lock:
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

    def reply(self, status, data, mime='application/json', cookie=None):
        if status >= 400 and isinstance(data, dict):
            # Every error has exactly this shape; the code is stable, the message is for people.
            # Defense in depth: text that looks like a local path or raw OS error is replaced.
            private = (str(self.hub.workspace), str(self.hub.data)) if getattr(self.server, 'hub', None) else ()
            data = {'error': safe_message(data.get('error') or '', private) or 'Request failed',
                    'code': data.get('code') or STATUS_CODES.get(status, 'ERROR')}
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', CSP)
        if cookie:
            secure = '; Secure' if self.headers.get('Host') in getattr(self.server, 'secure_hosts', {self.server.public_host}) else ''
            self.send_header('Set-Cookie', 'aterus=' + cookie + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000' + secure)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def identity(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get('Cookie', ''))
            return self.hub.device(cookie['aterus'].value) if 'aterus' in cookie else None
        except Exception:
            return None

    def do_GET(self):
        self.dispatch()

    def do_POST(self):
        self.dispatch()

    def dispatch(self):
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
        file = PUBLIC / name
        return self.reply(200, file.read_bytes(), CONTENT_TYPES[file.suffix])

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
    from connectivity import QuickTunnel
    hub.connection=QuickTunnel(actual,temporary_origin)
    return server
