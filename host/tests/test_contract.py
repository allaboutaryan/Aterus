"""HTTP-level security contract for the desktop host.

Each test pins one of the documented security invariants. They talk to a real
loopback server (or, where a socket cannot express the condition, to the real
Handler with a fake client address). Refactors must keep every test green; a
test may be tightened, never loosened.
"""
import hashlib
import hmac
import http.client
import io
import json
import os
from pathlib import Path
import socket
import stat
import tempfile
import threading
import time
import unittest
import urllib.parse
from email.message import Message
from types import SimpleNamespace
from unittest.mock import Mock, patch

import agents
import aterus
import connectivity
import http_server
import routes
from errors import safe_message

PUBLIC_HOST = 'phone.example'
PUBLIC_ORIGIN = 'https://' + PUBLIC_HOST
DEFAULT = object()

OWNER_ONLY = (
    ('GET', '/api/connect', None),
    ('GET', '/api/pair-requests', None),
    ('GET', '/api/pairing/qr?code=ABCDEF012345', None),
    ('GET', '/api/devices', None),
    ('GET', '/api/external/candidates', None),
    ('GET', '/api/external/terminals', None),
    ('POST', '/api/connect/start', {}),
    ('POST', '/api/connect/stop', {}),
    ('POST', '/api/pairing', {}),
    ('POST', '/api/pair-approve', {'id': 'x'}),
    ('POST', '/api/pair-reject', {'id': 'x'}),
    ('POST', '/api/revoke', {'hash': 'x'}),
    ('POST', '/api/device-name', {'hash': 'x', 'name': 'Tablet'}),
    ('GET', '/api/onboarding', None),
    ('POST', '/api/onboarding', {'done': True}),
    ('POST', '/api/external/discover', {'origin': 'http://127.0.0.1:1'}),
    ('POST', '/api/external/attach', {'source': 'x', 'native': 'y'}),
    ('POST', '/api/external/view', {'reference': 'x'}),
)
REQUIRED_CSP = {
    'default-src': "'self'",
    'frame-ancestors': "'none'",
    'object-src': "'none'",
    'base-uri': "'none'",
    'form-action': "'self'",
}


def isolated():
    return Path('/.dockerenv').exists() or Path('/run/.containerenv').exists()


class Response(SimpleNamespace):
    def json(self):
        return json.loads(self.body)


@unittest.skipUnless(isolated(), 'Security contract runs only in the isolated Docker container')
class ContractCase(unittest.TestCase):
    """Real Hub + real server on 127.0.0.1:0 with an inert tunnel manager."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.workspace = root / 'workspace'
        self.workspace.mkdir()
        self.hub = aterus.Hub(root / 'data', self.workspace)
        self.server = aterus.create_server(self.hub, 0, PUBLIC_ORIGIN)
        # Keep the real origin callback; never let a test start a tunnel.
        self.change_origin = self.hub.connection.on_origin
        self.tunnel = Mock()
        self.tunnel.status.return_value = {'state': 'stopped', 'installed': False, 'message': 'stopped'}
        self.hub.connection = self.tunnel
        self.server.request_timeout = 3
        self.server.handle_error = lambda *args: None
        self.port = self.server.server_address[1]
        self.local = '127.0.0.1:%d' % self.port
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.owner = self.hub.issue_device('This computer', True)
        self.phone = self.hub.issue_device('Phone')

    def tearDown(self):
        self.tunnel.start.assert_not_called()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.hub.close()
        self.temp.cleanup()

    def request(self, method, path, body=None, *, cookie=None, host=None, origin=DEFAULT,
                headers=(), content_type='application/json', length=None, send_body=True, timeout=3):
        host = host or self.local
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=timeout)
        try:
            connection.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
            connection.putheader('Host', host)
            data = b''
            if body is not None:
                data = body if isinstance(body, bytes) else json.dumps(body).encode()
            if method == 'POST':
                if origin is DEFAULT:
                    origin = (PUBLIC_ORIGIN if host == PUBLIC_HOST else 'http://' + host)
                if origin:
                    connection.putheader('Origin', origin)
                if content_type:
                    connection.putheader('Content-Type', content_type)
                connection.putheader('Content-Length', str(len(data) if length is None else length))
            if cookie:
                connection.putheader('Cookie', 'aterus=' + cookie)
            for name, value in headers:
                connection.putheader(name, value)
            connection.endheaders(data if (send_body and data) else None)
            response = connection.getresponse()
            result = Response(status=response.status, headers=response.msg, body=response.read())
            if result.status >= 400:
                self.assert_error_shape(result)
            return result
        finally:
            connection.close()

    def assert_error_shape(self, response):
        """Every API error is exactly {"error": message, "code": STABLE_CODE}."""
        self.assertTrue(response.headers['Content-Type'].startswith('application/json'), response.body)
        data = json.loads(response.body)
        self.assertEqual(set(data), {'error', 'code'}, data)
        self.assertIsInstance(data['error'], str)
        self.assertTrue(data['error'])
        self.assertRegex(data['code'], r'^[A-Z][A-Z_]*[A-Z]$')
        self.assert_no_leak(data['error'])

    def assert_no_leak(self, message):
        """Error text never carries absolute paths, local roots or raw OS error text."""
        for secret in (str(self.workspace), self.temp.name, str(Path(self.temp.name).resolve())):
            self.assertNotIn(secret, message)
        self.assertNotRegex(message, r'(?<![\w.:/~])/[\w.-]+|~/|(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\[\w.-]+\\', 'local path in: ' + message)
        self.assertNotRegex(message, r'\[Errno|Errno \d|No such file|Permission denied|Traceback', message)

    def bootstrap(self, token=None, **kwargs):
        return self.request('POST', '/api/bootstrap', {'token': token or self.hub.bootstrap}, **kwargs)

    def add_session(self, sid='s1', cwd=None):
        self.hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                         (sid, 'claude', 'Test', str(cwd or self.workspace), time.time(), 'exited', 0, '', ''))
        return sid

    def device_count(self):
        return len(self.hub.rows('SELECT hash FROM devices'))

    def wait_for(self, condition, limit=2):
        deadline = time.monotonic() + limit
        while not condition() and time.monotonic() < deadline:
            time.sleep(.01)
        return condition()


class OwnerBootstrapContract(ContractCase):
    """Invariant 1: one use, loopback only, local Host only, no proxy headers, constant time."""

    def test_valid_token_signs_in_once(self):
        token = self.hub.bootstrap
        first = self.bootstrap(token)
        self.assertEqual(first.status, 200)
        cookie = first.headers['Set-Cookie']
        self.assertIn('HttpOnly', cookie)
        self.assertIn('SameSite=Strict', cookie)
        self.assertNotIn('Secure', cookie, 'Plain-HTTP loopback cannot carry a Secure cookie')
        self.assertEqual(self.bootstrap(token).status, 403)

    def test_localhost_alias_is_a_local_host(self):
        self.assertEqual(self.bootstrap(host='localhost:%d' % self.port).status, 200)

    def test_rejections_leave_token_unused(self):
        token = self.hub.bootstrap
        cases = {
            'public host': dict(host=PUBLIC_HOST),
            'X-Forwarded-For': dict(headers=[('X-Forwarded-For', '203.0.113.9')]),
            'CF-Connecting-IP': dict(headers=[('CF-Connecting-IP', '203.0.113.9')]),
        }
        for label, kwargs in cases.items():
            with self.subTest(label):
                self.assertEqual(self.bootstrap(token, **kwargs).status, 403)
                self.assertEqual(self.hub.bootstrap, token)
        self.assertEqual(self.bootstrap('wrong-' + token).status, 403)
        self.assertEqual(self.hub.bootstrap, token)

    def test_comparison_is_constant_time(self):
        with patch('hmac.compare_digest', wraps=hmac.compare_digest) as compare:
            self.bootstrap('not-the-token')
        compare.assert_called()

    def test_rotation_issues_a_fresh_token_and_invalidates_the_unused_one(self):
        old = self.hub.bootstrap
        new = self.hub.rotate_bootstrap()
        self.assertNotEqual(new, old)
        self.assertGreaterEqual(len(new), 32)
        self.assertEqual(self.bootstrap(old).status, 403)
        self.assertEqual(self.bootstrap(new).status, 200)
        self.assertEqual(self.bootstrap(new).status, 403, 'a rotated token is still one-use')
        self.assertEqual(self.bootstrap(self.hub.rotate_bootstrap()).status, 200, 'each Open gets its own token')

    def test_signed_in_owner_reuses_its_device(self):
        devices = lambda: self.hub.rows('SELECT hash FROM devices')
        before = devices()
        token = self.hub.rotate_bootstrap()
        response = self.bootstrap(token, cookie=self.owner)
        self.assertEqual(response.status, 200)
        self.assertNotIn('Set-Cookie', response.headers, 'an existing owner cookie is kept')
        self.assertEqual(devices(), before, 'no new owner device for an already signed-in browser')
        self.assertEqual(self.bootstrap(token, cookie=self.owner).status, 403, 'the token is still consumed')
        self.assertEqual(self.request('GET', '/api/state', cookie=self.owner).status, 200)

    def test_non_owner_cookie_still_signs_in_as_a_new_owner_device(self):
        count = len(self.hub.rows('SELECT hash FROM devices'))
        response = self.bootstrap(self.hub.rotate_bootstrap(), cookie=self.phone)
        self.assertEqual(response.status, 200)
        self.assertIn('Set-Cookie', response.headers)
        self.assertEqual(len(self.hub.rows('SELECT hash FROM devices')), count + 1)

    def test_rejected_bootstrap_with_owner_cookie_leaves_token_unused(self):
        token = self.hub.rotate_bootstrap()
        self.assertEqual(self.bootstrap(token, cookie=self.owner, host=PUBLIC_HOST).status, 403)
        self.assertEqual(self.hub.bootstrap, token)

    def test_token_is_compared_under_the_hub_lock(self):
        # Rotation and consumption share hub.lock, so a superseded token can never win a race.
        held, original = [], hmac.compare_digest

        def compare(a, b):
            probe = threading.Thread(target=lambda: held.append(not self.hub.lock.acquire(blocking=False) or self.hub.lock.release()))
            probe.start()
            probe.join()
            return original(a, b)
        with patch('hmac.compare_digest', side_effect=compare):
            self.assertEqual(self.bootstrap(self.hub.rotate_bootstrap()).status, 200)
        self.assertEqual(held, [True])

    def test_non_loopback_client_is_rejected(self):
        body = json.dumps({'token': self.hub.bootstrap}).encode()
        handler = aterus.Handler.__new__(aterus.Handler)
        handler.command, handler.path, handler.request = 'POST', '/api/bootstrap', object()
        handler.client_address = ('10.0.0.5', 5000)
        handler.headers = Message()
        for name, value in {'Host': self.local, 'Origin': 'http://' + self.local,
                            'Content-Type': 'application/json', 'Content-Length': str(len(body))}.items():
            handler.headers[name] = value
        handler.rfile = io.BytesIO(body)
        handler.server = self.server
        handler.reply = lambda status, data, **kwargs: (status, data, kwargs)
        status, _, kwargs = handler.dispatch()
        self.assertEqual(status, 403)
        self.assertFalse(kwargs.get('cookie'))


class PairingContract(ContractCase):
    """Invariant 2: approval-gated, one-use, expiring pairing with verification codes."""

    def create_code(self):
        response = self.request('POST', '/api/pairing', {}, cookie=self.owner)
        self.assertEqual(response.status, 200)
        return response.json()

    def phone_request(self, code, **kwargs):
        return self.request('POST', '/api/pair-request', {'code': code, 'name': 'Phone'}, host=PUBLIC_HOST, **kwargs)

    def phone_status(self, pending):
        return self.request('POST', '/api/pair-status', {'id': pending['id'], 'secret': pending['secret']}, host=PUBLIC_HOST)

    def approve(self, pending, code=None):
        code = pending['verification'] if code is None else code
        return self.request('POST', '/api/pair-approve', {'id': pending['id'], 'code': code}, cookie=self.owner)

    def test_owner_state_counts_waiting_phones(self):
        state = lambda cookie: self.request('GET', '/api/state', cookie=cookie).json()
        self.assertEqual(state(self.owner)['pending_pairs'], 0)
        pending = self.phone_request(self.create_code()['code']).json()
        self.assertEqual(state(self.owner)['pending_pairs'], 1)
        self.assertNotIn('pending_pairs', state(self.phone), 'only the owner learns about waiting phones')
        self.request('POST', '/api/pair-reject', {'id': pending['id']}, cookie=self.owner)
        self.assertEqual(state(self.owner)['pending_pairs'], 0)

    def test_three_wrong_codes_reject_the_request(self):
        before = self.device_count()
        pending = self.phone_request(self.create_code()['code']).json()
        wrong = str((int(pending['verification']) + 1) % 1000000).zfill(6)
        self.assertEqual(self.approve(pending, 'abc').json()['code'], 'PAIRING_CODE_FORMAT', 'a typo is not a try')
        for _ in range(2):
            response = self.approve(pending, wrong)
            self.assertEqual((response.status, response.json()['code']), (400, 'PAIRING_CODE_MISMATCH'))
        response = self.approve(pending, wrong)
        self.assertEqual((response.status, response.json()['code']), (400, 'PAIRING_REJECTED'))
        self.assertEqual(self.approve(pending).status, 400, 'the right code no longer helps')
        status = self.phone_status(pending)
        self.assertEqual(status.json(), {'state': 'rejected'})
        self.assertIsNone(status.headers['Set-Cookie'])
        self.assertEqual(self.device_count(), before)

    def test_code_shape_and_expiry(self):
        created = self.create_code()
        self.assertRegex(created['code'], r'^[0-9A-F]{12}$')
        self.assertEqual(created['expires_in'], 600)
        self.assertTrue(created['url'].startswith(PUBLIC_ORIGIN + '/#pair='))
        now = time.time()
        self.hub.pair_gate.clock = lambda: now + 601
        self.assertEqual(self.phone_request(created['code']).status, 400)

    def test_no_token_before_approval_then_exactly_one(self):
        before = self.device_count()
        code = self.create_code()['code']
        response = self.phone_request(code)
        self.assertEqual(response.status, 202)
        self.assertIsNone(response.headers['Set-Cookie'])
        pending = response.json()
        self.assertRegex(pending['verification'], r'^\d{6}$')
        status = self.phone_status(pending)
        self.assertEqual(status.json(), {'state': 'pending'})
        self.assertIsNone(status.headers['Set-Cookie'])
        self.assertEqual(self.device_count(), before)
        listed = self.request('GET', '/api/pair-requests', cookie=self.owner).json()
        self.assertEqual([r['id'] for r in listed], [pending['id']])
        self.assertNotIn(pending['verification'].encode(), self.request('GET', '/api/pair-requests', cookie=self.owner).body,
                         'the owner screen never shows the code: the owner types what the phone shows')
        self.assertEqual(self.request('POST', '/api/pair-approve', {'id': pending['id']}, cookie=self.owner).status, 400,
                         'approval needs the code')
        self.assertEqual(self.approve(pending).status, 200)
        approved = self.phone_status(pending)
        self.assertEqual(approved.json(), {'state': 'approved'})
        cookie = approved.headers['Set-Cookie']
        for flag in ('HttpOnly', 'SameSite=Strict', 'Secure'):
            self.assertIn(flag, cookie)
        token = cookie.split(';')[0].split('=', 1)[1]
        self.assertEqual(self.device_count(), before + 1)
        replay = self.phone_status(pending)
        self.assertEqual(replay.json(), {'state': 'expired'})
        self.assertIsNone(replay.headers['Set-Cookie'])
        state = self.request('GET', '/api/state', cookie=token, host=PUBLIC_HOST)
        self.assertEqual(state.status, 200)
        self.assertFalse(state.json()['owner'])

    def test_code_is_single_use_and_rejection_issues_nothing(self):
        code = self.create_code()['code']
        pending = self.phone_request(code).json()
        self.assertEqual(self.phone_request(code).status, 400)
        self.request('POST', '/api/pair-reject', {'id': pending['id']}, cookie=self.owner)
        rejected = self.phone_status(pending)
        self.assertEqual(rejected.json(), {'state': 'rejected'})
        self.assertIsNone(rejected.headers['Set-Cookie'])

    def test_wrong_secret_cannot_claim(self):
        pending = self.phone_request(self.create_code()['code']).json()
        self.approve(pending)
        forged = self.phone_status(dict(pending, secret='forged'))
        self.assertEqual(forged.status, 400)
        self.assertIsNone(forged.headers['Set-Cookie'])

    def test_attempt_rate_limit(self):
        for _ in range(20):
            self.assertEqual(self.phone_request('000000000000').status, 400)
        limited = self.phone_request('000000000000')
        self.assertEqual(limited.status, 400)
        self.assertIn('Too many', limited.json()['error'])

    def test_pending_request_cap(self):
        self.hub.pair_gate.pending = {str(i): {'expires_at': time.time() + 300, 'state': 'pending'} for i in range(32)}
        response = self.phone_request(self.create_code()['code'])
        self.assertEqual(response.status, 400)
        self.assertIn('pending', response.json()['error'])

    def test_origin_change_resets_all_pairing_state(self):
        code = self.create_code()['code']
        pending = self.phone_request(code).json()
        fresh = self.create_code()['code']
        self.change_origin('https://new-tunnel.example')
        self.assertEqual(self.hub.pair_gate.codes, {})
        self.assertEqual(self.phone_status(pending).json(), {'state': 'rejected'})
        self.assertEqual(self.phone_request(fresh).status, 400)

    def test_devices_are_stored_hashed(self):
        digest = hashlib.sha256(self.phone.encode()).hexdigest()
        self.assertTrue(self.hub.rows('SELECT hash FROM devices WHERE hash=?', (digest,)))
        self.assertNotIn(self.phone.encode(), (self.hub.data / 'aterus.db').read_bytes())

    def test_idle_devices_expire_after_thirty_days(self):
        digest = hashlib.sha256(self.phone.encode()).hexdigest()
        self.hub.execute('UPDATE devices SET seen=? WHERE hash=?', (time.time() - 29 * 86400, digest))
        self.assertEqual(self.request('GET', '/api/state', cookie=self.phone).status, 200)
        self.hub.execute('UPDATE devices SET seen=? WHERE hash=?', (time.time() - 31 * 86400, digest))
        self.assertEqual(self.request('GET', '/api/state', cookie=self.phone).status, 401)

    def test_revoke_and_sign_out(self):
        digest = hashlib.sha256(self.phone.encode()).hexdigest()
        self.assertEqual(self.request('POST', '/api/revoke', {'hash': digest}, cookie=self.owner).status, 200)
        self.assertEqual(self.request('GET', '/api/state', cookie=self.phone).status, 401)
        owner_hash = hashlib.sha256(self.owner.encode()).hexdigest()
        self.assertEqual(self.request('POST', '/api/revoke', {'hash': owner_hash}, cookie=self.owner).status, 400)
        other = self.hub.issue_device('Tablet')
        self.assertEqual(self.request('POST', '/api/logout', {}, cookie=other).status, 200)
        self.assertEqual(self.request('GET', '/api/state', cookie=other).status, 401)


class RequestCheckContract(ContractCase):
    """Invariant 3: central request checks run before any handler."""

    def test_rejections(self):
        cases = [
            ('unknown host', 403, dict(method='GET', path='/api/state', host='evil.example')),
            ('missing origin', 403, dict(origin=None)),
            ('foreign origin', 403, dict(origin='http://evil.example')),
            ('cross-site api read', 403, dict(method='GET', path='/api/state', headers=[('Sec-Fetch-Site', 'cross-site')])),
            ('cross-site post', 403, dict(headers=[('Sec-Fetch-Site', 'cross-site')])),
            ('duplicate cookie', 400, dict(headers=[('Cookie', 'aterus=x')])),
            ('duplicate origin', 400, dict(headers=[('Origin', 'http://LOCAL')])),
            ('duplicate content-type', 400, dict(headers=[('Content-Type', 'application/json')])),
            ('text body', 400, dict(content_type='text/plain')),
            ('form body', 400, dict(content_type='application/x-www-form-urlencoded')),
            ('transfer-encoding', 400, dict(headers=[('Transfer-Encoding', 'chunked')])),
            ('empty body', 413, dict(body=b'', length=0)),
            ('oversized json', 413, dict(body=b'{}', length=32769, send_body=False)),
            ('oversized upload', 413, dict(path='/api/upload', body=b'{}', length=6 * 1024 * 1024 + 1, send_body=False)),
            ('non-object json', 400, dict(body=b'[]')),
        ]
        for label, expected, spec in cases:
            spec = dict(spec)
            method, path = spec.pop('method', 'POST'), spec.pop('path', '/api/input')
            spec['headers'] = [(n, v.replace('LOCAL', self.local)) for n, v in spec.get('headers', [])]
            spec.setdefault('cookie', self.owner)
            if method == 'POST':
                spec.setdefault('body', {'id': 'none', 'text': 'x'})
            with self.subTest(label):
                response = self.request(method, path, **spec)
                self.assertEqual(response.status, expected, response.body)

    def test_unauthenticated_large_post_is_rejected_before_body_is_read(self):
        # The body is never sent. A server that read it would block until our
        # client timeout (well before the server deadline) and fail the test.
        for path, length in (('/api/upload', 5 * 1024 * 1024), ('/api/sessions', 32768)):
            with self.subTest(path):
                response = self.request('POST', path, b'', length=length, send_body=False, timeout=2)
                self.assertEqual(response.status, 401)

    def test_per_client_and_global_admission(self):
        server = aterus.Server(('127.0.0.1', 0), aterus.Handler)
        server.max_workers, server.max_client_workers = 3, 1
        requests = [object() for _ in range(4)]
        try:
            with patch.object(aterus.ThreadingHTTPServer, 'process_request'), \
                    patch.object(server, 'shutdown_request') as rejected:
                server.process_request(requests[0], ('10.0.0.1', 1))
                server.process_request(requests[1], ('10.0.0.1', 2))
                rejected.assert_called_once_with(requests[1])
                server.process_request(requests[2], ('10.0.0.2', 3))
                server.process_request(requests[3], ('10.0.0.3', 4))
                self.assertEqual(server.workers, 3)
                server.process_request(object(), ('10.0.0.4', 5))
                self.assertEqual(rejected.call_count, 2)
                for request, client in zip((requests[0], requests[2], requests[3]), ('10.0.0.1', '10.0.0.2', '10.0.0.3')):
                    server.release_request(request, client)
                self.assertEqual((server.workers, server.client_workers, server.deadlines), (0, {}, {}))
        finally:
            for timer in list(server.deadlines.values()):
                timer.cancel()
            server.server_close()

    def test_deadline_closes_stalled_request(self):
        self.server.request_timeout = .2
        stalled = socket.create_connection(('127.0.0.1', self.port), timeout=2)
        try:
            stalled.sendall(b'GET / HTTP/1.1\r\nHost: ')
            try:
                self.assertEqual(stalled.recv(1), b'')
            except ConnectionResetError:
                pass
        finally:
            stalled.close()
        self.assertTrue(self.wait_for(lambda: self.server.workers == 0))


class HeaderContract(ContractCase):
    """Invariant 4: security headers on every response, including errors."""

    def assert_security_headers(self, headers, api=True):
        directives = {}
        for part in headers['Content-Security-Policy'].split(';'):
            name, _, value = part.strip().partition(' ')
            directives[name] = value
        for name, value in REQUIRED_CSP.items():
            self.assertEqual(directives.get(name), value, name)
        for name, value in directives.items():
            self.assertNotIn('*', value, name)
            self.assertNotIn('http:', value, name)
            self.assertNotIn('https:', value, name)
            if name in ('script-src', 'default-src'):
                self.assertNotIn("'unsafe-inline'", value)
                self.assertNotIn("'unsafe-eval'", value)
        self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')
        self.assertEqual(headers['X-Frame-Options'], 'DENY')
        self.assertEqual(headers['Referrer-Policy'], 'no-referrer')
        if api:
            self.assertEqual(headers['Cache-Control'], 'no-store')

    def test_headers_on_assets_api_and_errors(self):
        with patch.object(self.hub.pair_gate, 'requests', side_effect=RuntimeError('secret detail')):
            responses = {
                'index': (self.request('GET', '/'), False),
                'script': (self.request('GET', '/js/main.js'), False),
                'api 200': (self.request('GET', '/api/state', cookie=self.owner), True),
                'api 401': (self.request('GET', '/api/state'), True),
                'api 403': (self.request('GET', '/api/state', host='evil.example'), True),
                'api 400': (self.request('POST', '/api/input', b'[]', cookie=self.owner), True),
                'not found': (self.request('GET', '/nope'), True),
                'internal': (self.request('GET', '/api/pair-requests', cookie=self.owner), True),
            }
        self.assertEqual(responses['internal'][0].status, 500)
        self.assertNotIn(b'secret detail', responses['internal'][0].body)
        for label, (response, api) in responses.items():
            with self.subTest(label):
                self.assert_security_headers(response.headers, api)

    def test_headers_on_protocol_errors(self):
        # Rejected by the HTTP parser itself (too many headers), never by our handlers.
        raw = socket.create_connection(('127.0.0.1', self.port), timeout=3)
        try:
            raw.sendall(b'GET / HTTP/1.1\r\nHost: ' + self.local.encode() + b'\r\n'
                        + b''.join(b'X-%d: y\r\n' % i for i in range(120)) + b'\r\n')
            response = http.client.HTTPResponse(raw)
            response.begin()
            self.assertEqual(response.status, 431)
            self.assert_security_headers(response.msg)
            self.assertEqual(json.loads(response.read())['code'], 'HEADERS_TOO_LARGE')
        finally:
            raw.close()


class ErrorCodeContract(ContractCase):
    """API errors carry a stable machine-readable code beside the human message."""

    def code(self, response):
        return response.status, response.json()['code']

    def test_central_check_codes(self):
        post = lambda **kwargs: self.request('POST', kwargs.pop('path', '/api/input'),
                                             kwargs.pop('body', {'id': 'none', 'text': 'x'}),
                                             cookie=kwargs.pop('cookie', self.owner), **kwargs)
        cases = [
            ('unknown host', self.request('GET', '/api/state', host='evil.example'), 403, 'HOST_REJECTED'),
            ('cross-site', self.request('GET', '/api/state', headers=[('Sec-Fetch-Site', 'cross-site')]), 403, 'CROSS_SITE'),
            ('origin', post(origin='http://evil.example'), 403, 'ORIGIN_REJECTED'),
            ('duplicate header', post(headers=[('Cookie', 'aterus=x')]), 400, 'DUPLICATE_HEADER'),
            ('content type', post(content_type='text/plain'), 400, 'UNSUPPORTED_MEDIA_TYPE'),
            ('transfer encoding', post(headers=[('Transfer-Encoding', 'chunked')]), 400, 'TRANSFER_ENCODING'),
            ('empty body', post(body=b'', length=0), 413, 'INVALID_SIZE'),
            ('oversized', post(body=b'{}', length=32769, send_body=False), 413, 'TOO_LARGE'),
            ('non-object', post(body=b'[]'), 400, 'BAD_REQUEST'),
            ('unpaired', self.request('GET', '/api/state'), 401, 'UNPAIRED'),
            ('revoked cookie', self.request('GET', '/api/state', cookie='not-a-device'), 401, 'UNPAIRED'),
            ('owner only', self.request('GET', '/api/devices', cookie=self.phone), 403, 'OWNER_ONLY'),
            ('unknown api', self.request('GET', '/api/nope', cookie=self.owner), 404, 'NOT_FOUND'),
            ('unknown asset', self.request('GET', '/nope'), 404, 'NOT_FOUND'),
            ('post to asset', post(path='/js/main.js'), 404, 'NOT_FOUND'),
            ('bad bootstrap', self.bootstrap('wrong'), 403, 'BOOTSTRAP_REJECTED'),
            ('handler error', post(body={'id': 'none', 'text': 'x'}), 400, 'BAD_REQUEST'),
        ]
        for label, response, status, code in cases:
            with self.subTest(label):
                self.assertEqual(self.code(response), (status, code))

    def test_pairing_codes(self):
        pair = lambda code: self.request('POST', '/api/pair-request', {'code': code, 'name': 'Phone'}, host=PUBLIC_HOST)
        self.assertEqual(self.code(pair('000000000000')), (400, 'PAIRING_INVALID'))
        for _ in range(19):
            pair('000000000000')
        self.assertEqual(self.code(pair('000000000000')), (400, 'RATE_LIMITED'))
        self.hub.pair_gate.attempts.clear()
        self.hub.pair_gate.pending = {str(i): {'expires_at': time.time() + 300, 'state': 'pending'} for i in range(32)}
        code = self.request('POST', '/api/pairing', {}, cookie=self.owner).json()['code']
        self.assertEqual(self.code(pair(code)), (400, 'PAIRING_FULL'))

    def test_internal_errors_are_generic(self):
        with patch.object(self.hub.pair_gate, 'requests', side_effect=RuntimeError('secret detail')):
            response = self.request('GET', '/api/pair-requests', cookie=self.owner)
        self.assertEqual(self.code(response), (500, 'INTERNAL'))
        self.assertNotIn(b'secret detail', response.body)

    def test_upload_busy_code(self):
        self.server.upload_slot.acquire()
        try:
            response = self.request('POST', '/api/upload', {'id': 'x', 'name': 'a.txt', 'data': 'x' * 40000}, cookie=self.owner)
        finally:
            self.server.upload_slot.release()
        self.assertEqual(self.code(response), (503, 'BUSY'))


class TunnelRouteContract(ContractCase):
    """Invariant 8: the tunnel starts only on an explicit start request."""

    def test_query_string_cannot_turn_stop_into_start(self):
        self.tunnel.stop.return_value = {'state': 'stopped'}
        self.server.manual_origin = ''  # let the route reach the tunnel manager
        for path in ('/api/connect/stop?x=/start', '/api/connect/stop?/start'):
            with self.subTest(path):
                self.assertEqual(self.request('POST', path, {}, cookie=self.owner).status, 200)
        self.tunnel.start.assert_not_called()
        self.assertEqual(self.tunnel.stop.call_count, 2)

    def test_query_string_cannot_turn_reject_into_approve(self):
        decide = Mock(return_value={'state': 'rejected'})
        with patch.object(self.hub.pair_gate, 'decide', decide):
            self.request('POST', '/api/pair-reject?/api/pair-approve', {'id': 'x'}, cookie=self.owner)
            self.request('POST', '/api/pair-approve?x=1', {'id': 'y'}, cookie=self.owner)
        self.assertEqual([call.args for call in decide.call_args_list], [('x', False, None), ('y', True, None)])


class BindContract(unittest.TestCase):
    """A predictable port must not be shareable with another listener on Windows."""

    def bind(self, name):
        server = aterus.Server(('127.0.0.1', 0), aterus.Handler, bind_and_activate=False)
        server.socket.close()
        server.socket = Mock()
        with patch.object(http_server.os, 'name', name), \
                patch.object(http_server.socket, 'SO_EXCLUSIVEADDRUSE', 0x7fff, create=True), \
                patch.object(aterus.ThreadingHTTPServer, 'server_bind') as parent:
            server.server_bind()
        parent.assert_called_once_with()
        return server

    def test_windows_binds_exclusively(self):
        server = self.bind('nt')
        self.assertFalse(server.allow_reuse_address)
        server.socket.setsockopt.assert_called_once_with(http_server.socket.SOL_SOCKET, 0x7fff, 1)

    def test_posix_keeps_address_reuse(self):
        server = self.bind('posix')
        self.assertTrue(server.allow_reuse_address)
        server.socket.setsockopt.assert_not_called()


class FileContract(ContractCase):
    """Invariant 5: workspace-bounded, descriptor-pinned file access."""

    def setUp(self):
        super().setUp()
        outside = Path(self.temp.name) / 'outside.txt'
        outside.write_text('outside secret')
        (self.workspace / 'visible.txt').write_text('visible')
        (self.workspace / 'sub').mkdir()
        (self.workspace / 'sub' / 'nested.txt').write_text('nested')
        (self.workspace / '.env').write_text('hidden secret')
        (self.workspace / 'node_modules' / 'pkg').mkdir(parents=True)
        (self.workspace / 'node_modules' / 'pkg' / 'index.js').write_text('dependency')
        (self.workspace / 'link.txt').symlink_to(outside)
        (self.workspace / 'linked-dir').symlink_to(Path(self.temp.name), target_is_directory=True)
        os.mkfifo(self.workspace / 'pipe')
        self.sid = self.add_session()

    def test_listing_excludes_hidden_dependencies_links_and_special_files(self):
        files = self.request('GET', '/api/files?id=' + self.sid, cookie=self.owner).json()
        self.assertEqual(sorted(f['path'] for f in files), ['sub/nested.txt', 'visible.txt'])

    def test_preview_and_download_refuse_escapes(self):
        self.assertEqual(self.request('GET', '/api/preview?id=s1&path=visible.txt', cookie=self.owner).json()['text'], 'visible')
        for path in ('../outside.txt', '/etc/hosts', 'sub/../../outside.txt', '.env', 'node_modules/pkg/index.js',
                     'link.txt', 'linked-dir/outside.txt', 'pipe', ''):
            for route in ('/api/preview', '/api/file'):
                with self.subTest(route=route, path=path):
                    response = self.request('GET', '%s?id=s1&path=%s' % (route, path), cookie=self.owner, timeout=2)
                    self.assertEqual(response.status, 400)
                    self.assertNotIn(b'secret', response.body)

    def test_session_outside_workspace_is_refused(self):
        self.add_session('away', Path(self.temp.name))
        for route in ('/api/files', '/api/preview', '/api/output'):
            with self.subTest(route):
                self.assertEqual(self.request('GET', route + '?id=away&path=outside.txt', cookie=self.owner).status, 400)

    def test_uploads_are_exclusive_creates_in_uploads(self):
        upload = lambda name: self.request('POST', '/api/upload', {'id': self.sid, 'name': name, 'data': 'aGk='}, cookie=self.phone)
        self.assertEqual(upload('note.txt').status, 201)
        target = self.workspace / 'uploads' / 'note.txt'
        self.assertEqual(target.read_bytes(), b'hi')
        self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o600)
        self.assertEqual(upload('note.txt').status, 400)
        self.assertEqual(target.read_bytes(), b'hi')
        for name in ('../escape.txt', '.hidden', 'a/b.txt', ''):
            with self.subTest(name):
                self.assertEqual(upload(name).status, 400)
        self.assertFalse((Path(self.temp.name) / 'escape.txt').exists())

    def test_uploads_symlink_is_not_followed(self):
        (self.workspace / 'uploads').symlink_to(Path(self.temp.name), target_is_directory=True)
        response = self.request('POST', '/api/upload', {'id': self.sid, 'name': 'x.txt', 'data': 'aGk='}, cookie=self.owner)
        self.assertEqual(response.status, 400)
        self.assertFalse((Path(self.temp.name) / 'x.txt').exists())

    def test_windows_file_operations_stay_disabled(self):
        session = self.hub.session(self.sid)
        # Pass containment so the Windows guard itself is what refuses.
        with patch.object(self.hub, 'session_allowed', return_value=True), patch('os.name', 'nt'):
            with self.assertRaisesRegex(ValueError, 'Windows'):
                self.hub.project_directory(session)
            with self.assertRaisesRegex(ValueError, 'Windows'):
                self.hub.upload(self.sid, 'w.txt', 'aGk=')



class DevicesContract(ContractCase):
    """The owner's device list: names, pairing date, last use, rename and revoke."""

    def digest(self, token):
        return hashlib.sha256(token.encode()).hexdigest()

    def rename(self, device, name, cookie=DEFAULT):
        return self.request('POST', '/api/device-name', {'hash': device, 'name': name},
                            cookie=self.owner if cookie is DEFAULT else cookie)

    def test_list_shows_names_dates_and_this_device(self):
        rows = {row['name']: row for row in self.request('GET', '/api/devices', cookie=self.owner).json()}
        self.assertEqual(set(rows), {'This computer', 'Phone'})
        for row in rows.values():
            self.assertEqual(set(row), {'hash', 'name', 'owner', 'seen', 'created', 'current', 'paired_before'})
            self.assertAlmostEqual(row['created'], time.time(), delta=60)
            self.assertIsNone(row['paired_before'])
        self.assertTrue(rows['This computer']['current'])
        self.assertFalse(rows['Phone']['current'])
        self.assertEqual(rows['Phone']['hash'], self.digest(self.phone))

    def test_rename_is_trimmed_and_shown(self):
        response = self.rename(self.digest(self.phone), '  Aryan\'s iPhone  ')
        self.assertEqual(response.status, 200)
        self.assertEqual(response.json(), {'ok': True, 'name': "Aryan's iPhone"})
        names = [row['name'] for row in self.request('GET', '/api/devices', cookie=self.owner).json()]
        self.assertIn("Aryan's iPhone", names)
        self.assertEqual(self.rename(self.digest(self.phone), 'x' * 40).status, 200, '40 characters is allowed')

    def test_rename_refuses_bad_names(self):
        target = self.digest(self.phone)
        for name in ('', '   ', 'x' * 41, 'bad\x00name', 'tab\tname', 'rtl\u202eexe', 'zero\u200bwidth', 'del\x7f', 'lone\ud800half',
                     'line\u2028break', 'para\u2029break', 'private\ue000use', 'unassigned\U000e0fff', 12, None):
            with self.subTest(name=repr(name)[:20]):
                response = self.rename(target, name)
                self.assertEqual((response.status, response.json()['code']), (400, 'DEVICE_NAME_INVALID'))
        names = [row['name'] for row in self.request('GET', '/api/devices', cookie=self.owner).json()]
        self.assertIn('Phone', names, 'a refused name changes nothing')

    def test_rename_unknown_device_and_non_owner(self):
        unknown = self.rename('0' * 64, 'Tablet')
        self.assertEqual((unknown.status, unknown.json()['code']), (400, 'DEVICE_NOT_FOUND'))
        for device in (None, 12, ['x'], 'not-a-hash', self.digest(self.phone).upper(), self.digest(self.phone) + '0'):
            with self.subTest(device=repr(device)[:20]):
                response = self.rename(device, 'Tablet')
                self.assertEqual((response.status, response.json()['code']), (400, 'DEVICE_NOT_FOUND'))
        denied = self.rename(self.digest(self.owner), 'Mine now', cookie=self.phone)
        self.assertEqual((denied.status, denied.json()['code']), (403, 'OWNER_ONLY'))
        self.assertEqual(self.request('POST', '/api/device-name', {'hash': self.digest(self.phone), 'name': 'x'},
                                      cookie=None).status, 401)

    def test_old_schema_database_migrates_without_loss(self):
        # An old-schema database, copied into a fresh data folder as an upgrade would find it.
        root = Path(self.temp.name)
        original = root / 'old.db'
        old = __import__('sqlite3').connect(original)
        old.executescript('''
        CREATE TABLE sessions(id TEXT PRIMARY KEY, agent TEXT, title TEXT,
          cwd TEXT, created REAL, state TEXT, exit_code INTEGER, model TEXT, native_id TEXT);
        CREATE TABLE devices(hash TEXT PRIMARY KEY, name TEXT, owner INTEGER, seen REAL);
        ''')
        token = 'old-phone-token'
        old.execute('INSERT INTO devices VALUES(?,?,?,?)', (self.digest(token), 'Old phone', 0, time.time()))
        old.execute("INSERT INTO sessions VALUES('s1','claude','Kept',?,1.0,'stopped',0,'','')", (str(self.workspace),))
        old.commit()
        old.close()
        data = root / 'upgraded'
        data.mkdir()
        __import__('shutil').copy(original, data / 'aterus.db')
        before = time.time()
        hub = aterus.Hub(data, self.workspace)
        try:
            row = hub.rows('SELECT * FROM devices WHERE hash=?', (self.digest(token),))[0]
            self.assertEqual((row['name'], row['owner']), ('Old phone', 0))
            self.assertIsNone(row['created'], 'old rows get NULL, not an invented date')
            self.assertEqual(hub.rows('SELECT title FROM sessions'), [{'title': 'Kept'}])
            self.assertIsNotNone(hub.device(token), 'an old device keeps working')
            listed = hub.list_devices(None)
            self.assertGreaterEqual(listed[0]['paired_before'], before - 1)
            since = listed[0]['paired_before']
            fresh = hub.issue_device('New phone')
            self.assertAlmostEqual(hub.device(fresh)['created'], time.time(), delta=60)
        finally:
            hub.close()
        hub = aterus.Hub(data, self.workspace)
        try:
            self.assertEqual(hub.list_devices(None)[0]['paired_before'], since, 'reopening keeps the first upgrade time')
            self.assertEqual(len(hub.rows('SELECT hash FROM devices')), 2)
        finally:
            hub.close()
        self.assertEqual(__import__('sqlite3').connect(original).execute('SELECT COUNT(*) FROM devices').fetchone()[0], 1,
                         'the copied original is untouched')

    def test_migration_interrupted_after_saving_the_date_finishes_with_that_date(self):
        # A crash after the upgrade time was saved but before the column was added.
        data = Path(self.temp.name) / 'interrupted'
        data.mkdir()
        old = __import__('sqlite3').connect(data / 'aterus.db')
        old.executescript('''
        CREATE TABLE devices(hash TEXT PRIMARY KEY, name TEXT, owner INTEGER, seen REAL);
        CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
        INSERT INTO settings VALUES('devices_created_since', '1000.0');
        ''')
        old.execute('INSERT INTO devices VALUES(?,?,?,?)', (self.digest('old'), 'Old phone', 0, time.time()))
        old.commit()
        old.close()
        hub = aterus.Hub(data, self.workspace)
        try:
            row = hub.list_devices(None)[0]
            self.assertEqual((row['name'], row['created'], row['paired_before']), ('Old phone', None, 1000.0))
        finally:
            hub.close()


class OnboardingContract(ContractCase):
    """First-run state: a plain owner-level flag, kept across restarts; owner only."""

    def test_flag_round_trip_and_persistence(self):
        self.assertEqual(self.request('GET', '/api/onboarding', cookie=self.owner).json(), {'done': False})
        done = self.request('POST', '/api/onboarding', {'done': True}, cookie=self.owner)
        self.assertEqual((done.status, done.json()), (200, {'done': True}))
        self.assertEqual(self.hub.rows("SELECT value FROM settings WHERE key='onboarded'"), [{'value': '1'}])
        self.assertEqual(self.request('POST', '/api/onboarding', {'done': False}, cookie=self.owner).json(), {'done': False})
        self.request('POST', '/api/onboarding', {'done': True}, cookie=self.owner)
        data = self.hub.data
        self.hub.close()
        self.hub = aterus.Hub(data, self.workspace)
        self.assertTrue(self.hub.onboarded())

    def test_only_a_boolean_is_accepted(self):
        for body in ({}, {'done': 'yes'}, {'done': 1}, {'done': None}):
            with self.subTest(body=body):
                response = self.request('POST', '/api/onboarding', body, cookie=self.owner)
                self.assertEqual(response.status, 400)
        self.assertFalse(self.hub.onboarded())

    def test_devices_get_the_normal_denial(self):
        for method, body in (('GET', None), ('POST', {'done': True})):
            response = self.request(method, '/api/onboarding', body, cookie=self.phone)
            self.assertEqual((response.status, response.json()['code']), (403, 'OWNER_ONLY'))
        self.assertEqual(self.request('GET', '/api/onboarding').status, 401)
        self.assertFalse(self.hub.onboarded())

class FolderPickerContract(ContractCase):
    """GET /api/folders lists visible real folders inside the workspace, relative paths only."""

    def setUp(self):
        super().setUp()
        for name in ('app', 'docs', 'app/src', 'app/src/deep', '.git', 'node_modules', 'Zeta'):
            (self.workspace / name).mkdir(parents=True, exist_ok=True)
        (self.workspace / 'readme.txt').write_text('file, not folder')
        (self.workspace / 'linked').symlink_to(Path(self.temp.name), target_is_directory=True)
        (Path(self.temp.name) / 'outside-secret').mkdir()

    def code(self, response):
        return response.status, response.json()['code']

    def folders(self, path=None, cookie=DEFAULT):
        query = '' if path is None else '?path=' + urllib.parse.quote(path, safe='')
        return self.request('GET', '/api/folders' + query, cookie=self.phone if cookie is DEFAULT else cookie)

    def test_lists_visible_folders_only(self):
        response = self.folders()
        self.assertEqual(response.status, 200)
        data = response.json()
        self.assertEqual(data['path'], '')
        self.assertIsNone(data['parent'])
        self.assertEqual([f['name'] for f in data['folders']], ['app', 'docs', 'Zeta'])
        self.assertEqual([f['path'] for f in data['folders']], ['app', 'docs', 'Zeta'])
        self.assertFalse(data['truncated'])
        self.assertNotIn(str(self.workspace).encode(), response.body, 'no absolute paths')

    def test_only_folders_the_picker_can_open_are_listed(self):
        # Every listed path must pass the same check as browsing into it, and names that can
        # look like other names (bidirectional overrides, zero-width marks) are left out.
        for name in ('~backup', 'back\\slash', 'evil\u202etxt.exe', 'zero\u200bwidth'):
            (self.workspace / name).mkdir()
        names = [f['name'] for f in self.folders().json()['folders']]
        self.assertEqual(names, ['app', 'docs', 'Zeta'])
        for folder in self.folders().json()['folders']:
            self.assertEqual(self.folders(folder['path']).status, 200)

    def test_nested_folders_and_parent(self):
        data = self.folders('app/src').json()
        self.assertEqual((data['path'], data['parent']), ('app/src', 'app'))
        self.assertEqual(data['folders'], [{'name': 'deep', 'path': 'app/src/deep'}])
        self.assertEqual(self.folders('app').json()['parent'], '')

    def test_escapes_hidden_and_dependency_paths_are_refused(self):
        for path in ('../', '..', '/etc', 'app/../..', 'app/../../x', '.git', 'node_modules', 'app//src', 'app/', '~',
                     'C:\\Windows', 'a\x00b', 'x' * 1100):
            with self.subTest(path=path[:40]):
                response = self.folders(path)
                self.assertEqual(response.status, 400)
                self.assertNotIn(b'outside-secret', response.body)

    def test_symlinked_and_missing_folders(self):
        self.assertEqual(self.code(self.folders('linked')), (400, 'FILE_FORBIDDEN'), 'links are not followed')
        self.assertEqual(self.code(self.folders('missing')), (400, 'FILE_NOT_FOUND'))
        self.assertEqual(self.code(self.folders('readme.txt')), (400, 'FILE_NOT_FOUND'))

    def test_names_that_are_not_utf8_are_skipped(self):
        os.mkdir(bytes(self.workspace) + b'/bad-\xff-name')
        names = [f['name'] for f in self.folders().json()['folders']]
        self.assertEqual(names, ['app', 'docs', 'Zeta'])

    def test_long_listings_are_capped(self):
        many = self.workspace / 'many'
        for index in range(305):
            (many / ('d%03d' % index)).mkdir(parents=True)
        data = self.folders('many').json()
        self.assertEqual(len(data['folders']), 300)
        self.assertTrue(data['truncated'])

    def test_device_access(self):
        self.assertEqual(self.folders(cookie=self.owner).status, 200)
        self.assertEqual(self.folders(cookie=None).status, 401)

    def test_windows_uses_the_file_access_error(self):
        session = self.hub.session(self.add_session('w'))
        with patch.object(self.hub, 'session_allowed', return_value=True), patch('os.name', 'nt'):
            with self.assertRaises(ValueError) as files_error:
                self.hub.project_directory(session)
            with self.assertRaises(ValueError) as folders_error:
                self.hub.list_folders('')
        self.assertEqual(str(folders_error.exception), str(files_error.exception))


class SafeErrorContract(ContractCase):
    """File and OS failures map to stable codes with human text; nothing local leaks."""

    def setUp(self):
        super().setUp()
        (self.workspace / 'visible.txt').write_text('visible')
        (self.workspace / 'folder').mkdir()
        locked = self.workspace / 'locked.txt'
        locked.write_text('locked')
        locked.chmod(0)
        self.sid = self.add_session()

    def error(self, response):
        data = response.json()
        return response.status, data['code']

    def get(self, route, path):
        return self.request('GET', '%s?id=%s&path=%s' % (route, self.sid, path), cookie=self.owner)

    def test_file_errors_have_stable_codes(self):
        cases = [
            ('missing file', 'missing.txt', 'FILE_NOT_FOUND'),
            ('missing folder', 'nope/missing.txt', 'FILE_NOT_FOUND'),
            ('folder', 'folder', 'NOT_A_FILE'),
            ('file used as folder', 'visible.txt/x', 'FILE_NOT_FOUND'),
            ('unreadable', 'locked.txt', 'FILE_FORBIDDEN'),
        ]
        for label, path, code in cases:
            for route in ('/api/preview', '/api/file'):
                with self.subTest(label, route=route):
                    self.assertEqual(self.error(self.get(route, path)), (400, code))

    def test_existing_upload_name(self):
        upload = lambda: self.request('POST', '/api/upload', {'id': self.sid, 'name': 'a.txt', 'data': 'aGk='}, cookie=self.owner)
        self.assertEqual(upload().status, 201)
        response = upload()
        self.assertEqual(self.error(response), (400, 'FILE_EXISTS'))

    def test_deleted_session_folder(self):
        gone = self.workspace / 'gone'
        gone.mkdir()
        sid = self.add_session('gone', gone)
        gone.rmdir()
        for route in ('/api/files', '/api/preview'):
            with self.subTest(route):
                response = self.request('GET', '%s?id=%s&path=x.txt' % (route, sid), cookie=self.owner)
                self.assertEqual(self.error(response), (400, 'FILE_NOT_FOUND'))

    def test_malformed_requests(self):
        bad_json = self.request('POST', '/api/input', b'{"id": ', cookie=self.owner)
        self.assertEqual(self.error(bad_json), (400, 'INVALID_JSON'))
        missing = self.request('POST', '/api/upload', {'name': 'a.txt', 'data': 'aGk='}, cookie=self.owner)
        self.assertEqual(self.error(missing), (400, 'MISSING_FIELD'))
        length = self.request('POST', '/api/input', b'{}', cookie=self.owner, headers=[], length='abc')
        self.assertEqual(self.error(length), (400, 'BAD_REQUEST'))

    def test_unexpected_os_error_is_generic(self):
        with patch.object(self.hub, 'open_file', side_effect=OSError(5, 'Input/output error', str(self.workspace / 'x'))):
            response = self.get('/api/preview', 'x')
        self.assertEqual(self.error(response), (400, 'FILE_UNAVAILABLE'))

    def test_messages_from_our_code_that_name_paths_are_scrubbed(self):
        with patch.object(self.hub, 'open_file', side_effect=ValueError('cannot open ' + str(self.workspace / 'x'))):
            response = self.get('/api/preview', 'x')
        self.assertEqual(response.status, 400)
        self.assertEqual(response.json()['error'], 'Request failed')


class SafeMessageContract(unittest.TestCase):
    """The scrub catches any local path shape and keeps ordinary text and URLs."""

    def test_local_paths_are_caught(self):
        for text in ('cannot open /tmp', 'failed at /etc', 'see /Users/me/x', 'open ~/.ssh/id', 'C:\\Users\\me',
                     'C:/Users/me', 'at \\\\server\\share\\x', '[Errno 2] gone', 'Traceback (most recent call last)',
                     'open file:///home/u/.cloudflared/cert.pem', 'FILE:/etc/x', 'cwd:/Users/me/proj', 'path:/tmp/x',
                     'Path: /tmp'):
            with self.subTest(text):
                self.assertIsNone(safe_message(text))

    def test_ordinary_text_is_kept(self):
        for text in ('Connected at https://abc.trycloudflare.com', 'input/output', 'and/or', 'N/A', 'Choose 12/16 px',
                     'Phone access is off.', 'Use the startup URL printed on the Mac.',
                     'See https://github.com/allaboutaryan/Aterus/issues', 'Time: 12:30'):
            with self.subTest(text):
                self.assertEqual(safe_message(text), text)

    def test_slash_commands_are_scrubbed_too(self):
        # Deliberately strict: "/login" cannot be told apart from a one-segment path such as
        # "/tmp", so error text quoting a slash command is replaced with the generic message.
        self.assertIsNone(safe_message('run /login to sign in'))

    def test_private_roots_are_caught(self):
        self.assertIsNone(safe_message('in workspace-root here', ('workspace-root',)))


class TunnelMessageContract(ContractCase):
    """Connection status text from the tunnel manager goes through the same scrub."""

    LEAKY = {'state': 'failed', 'installed': True,
             'message': 'cloudflared: open /Users/someone/.cloudflared/cert.pem: no such file or directory'}

    def test_status_message_is_scrubbed(self):
        self.tunnel.status.return_value = dict(self.LEAKY)
        self.server.manual_origin = ''
        connection = self.request('GET', '/api/connect', cookie=self.owner).json()['connection']
        for key in ('message', 'error'):
            self.assert_no_leak(connection[key])
            self.assertTrue(connection[key], 'a scrubbed message is replaced, not dropped')

    def test_change_messages_are_scrubbed(self):
        # Start and stop share one reply path; stop is used so the no-start guard in tearDown stays strict.
        self.tunnel.stop.return_value = dict(self.LEAKY, message='stopped C:\\Users\\x\\cloudflared.exe')
        self.server.manual_origin = ''
        connection = self.request('POST', '/api/connect/stop', {}, cookie=self.owner).json()['connection']
        self.assert_no_leak(connection['message'])
        self.assert_no_leak(connection['error'])
        self.assertEqual(connection['message'], routes.CONNECTION_PROBLEM)

    def test_clean_messages_pass_through(self):
        self.tunnel.status.return_value = {'state': 'ready', 'installed': True, 'message': 'Connected securely.'}
        self.server.manual_origin = ''
        connection = self.request('GET', '/api/connect', cookie=self.owner).json()['connection']
        self.assertEqual((connection['message'], connection['error']), ('Connected securely.', 'Connected securely.'))


class OwnerOnlyContract(ContractCase):
    """Invariant 6: owner actions refuse paired phones (403) and strangers (401)."""

    def test_owner_only_routes(self):
        for method, path, body in OWNER_ONLY:
            with self.subTest(path=path):
                self.assertEqual(self.request(method, path, body, cookie=self.phone).status, 403)
                self.assertEqual(self.request(method, path, body).status, 401)
        self.tunnel.start.assert_not_called()
        self.tunnel.stop.assert_not_called()


class RouteTableContract(unittest.TestCase):
    """Every route declares access; owner routes match the contract list exactly."""

    def test_owner_routes_match_contract(self):
        import routes
        declared = {(item.method, item.path) for item in routes.ROUTES.values() if item.access == 'owner'}
        expected = {(method, path.split('?')[0]) for method, path, _ in OWNER_ONLY}
        self.assertEqual(declared, expected)

    def test_public_routes_are_only_bootstrap_and_pairing(self):
        import routes
        public = {(item.method, item.path) for item in routes.ROUTES.values() if item.access == 'public'}
        self.assertEqual(public, {('POST', '/api/bootstrap'), ('POST', '/api/pair'),
                                  ('POST', '/api/pair-request'), ('POST', '/api/pair-status')})

    def test_route_requires_declared_access(self):
        import routes
        for access in ('', 'admin', None):
            with self.assertRaises(ValueError):
                routes.route('GET', '/api/never-registered', access)
        self.assertNotIn(('GET', '/api/never-registered'), routes.ROUTES)


class AssetContract(ContractCase):
    """Static shell: explicit allowlist and explicit content types; no directory serving."""

    def test_assets_have_explicit_content_types(self):
        import http_server
        for path, name in http_server.ASSETS.items():
            with self.subTest(path):
                response = self.request('GET', path)
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers['Content-Type'], http_server.CONTENT_TYPES[Path(name).suffix])
        self.assertTrue(self.request('GET', '/js/main.js').headers['Content-Type'].startswith('text/javascript'))

    def test_no_directory_or_unlisted_file_serving(self):
        for path in ('/vendor/', '/vendor', '/public/app.js', '/index.html', '/../hub.py', '/%2e%2e/hub.py',
                     '/hub.py', '/tests/test_contract.py', '/sw.js/', '/js/main.js/x', '/js/', '/js/package.json', '/app.js', '/style.css'):
            with self.subTest(path):
                self.assertEqual(self.request('GET', path).status, 404)
        self.assertEqual(self.request('POST', '/js/main.js', {}).status, 404)


class ExecutionContract(unittest.TestCase):
    """Invariant 8: direct exec, no shells, agent approvals untouched, tunnel only on request."""

    FORBIDDEN = ('dangerously', 'skip-permissions', 'yolo', 'bypass', 'full-auto', 'auto-approve', '--trust', 'sandbox')

    def test_no_shell_execution_in_host_sources(self):
        root = Path(aterus.__file__).resolve().parent
        for source in sorted(root.glob('*.py')):
            text = source.read_text()
            for pattern in ('shell=True', 'os.system(', 'os.popen(', "'/bin/sh'", '"/bin/sh"', 'cmd.exe'):
                with self.subTest(file=source.name, pattern=pattern):
                    self.assertNotIn(pattern, text)

    def test_agent_commands_never_disable_approvals(self):
        help_text = ' '.join(('SESSION_ID --resume --resume-id --session --model --no-alt-screen',
                              '--dangerously-skip-permissions --yolo --full-auto --bypass-approvals'))
        with patch.object(agents.shutil, 'which', side_effect=lambda name: '/usr/bin/' + name), \
                patch.object(agents, 'help_text', return_value=help_text):
            for agent in aterus.AGENTS:
                for resume in ('', 'session-1'):
                    with self.subTest(agent=agent, resume=resume):
                        try:
                            argv = agents.command(agent, 'model-a', resume)
                        except ValueError:
                            continue
                        self.assertIsInstance(argv, list)
                        self.assertTrue(argv[0].startswith('/usr/bin/'))
                        for arg in argv:
                            for word in self.FORBIDDEN:
                                self.assertNotIn(word, arg.lower())

    @unittest.skipUnless(isolated(), 'Binds a loopback socket; runs in the isolated container')
    def test_tunnel_never_starts_implicitly(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory) / 'w'
            workspace.mkdir()
            hub = aterus.Hub(Path(directory) / 'd', workspace)
            try:
                with patch.object(connectivity.subprocess, 'Popen') as popen:
                    server = aterus.create_server(hub, 0)
                    try:
                        self.assertFalse(hub.connection.enabled)
                        hub.connection.status()
                    finally:
                        server.server_close()
                popen.assert_not_called()
            finally:
                hub.close()


if __name__ == '__main__':
    unittest.main()
