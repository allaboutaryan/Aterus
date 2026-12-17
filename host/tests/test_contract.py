"""HTTP-level security contract for the desktop host.

Each test pins one of the documented security invariants. They talk to a real
loopback server (or, where a socket cannot express the condition, to the real
Handler with a fake client address). Refactors must keep every test green; a
test may be tightened, never loosened.
"""
import base64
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
from errors import ApiError, safe_message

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
    ('POST', '/api/sessions/delete', {'id': 'x'}),
    ('POST', '/api/agent-signals', {'agent': 'codex', 'enabled': True}),
    ('POST', '/api/relay', {'relay': ''}),
    ('POST', '/api/context/delete', {'id': 'x'}),
    ('POST', '/api/workspaces/add', {'path': '/tmp'}),
    ('POST', '/api/workspaces/choose', {}),
    ('POST', '/api/workspaces/remove', {'id': 'x'}),
    ('POST', '/api/workspaces/pin', {'id': 'x', 'pinned': True}),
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


class SessionLifetimeContract(ContractCase):
    """A device in daily use keeps its sign-in (sliding renewal), but never beyond 90 days
    from pairing; the 30-day idle limit and revoke are unchanged."""

    def digest(self, token):
        return hashlib.sha256(token.encode()).hexdigest()

    def set_cookie(self, response):
        return [value for name, value in response.headers.items() if name.lower() == 'set-cookie']

    def max_age(self, header):
        return int(header.split('Max-Age=')[1].split(';')[0])

    def test_active_device_cookie_is_renewed_once_a_day(self):
        self.hub.execute('UPDATE devices SET renewed=? WHERE hash=?', (time.time() - 2 * 86400, self.digest(self.phone)))
        first = self.request('GET', '/api/state', cookie=self.phone, host=PUBLIC_HOST)
        self.assertEqual(first.status, 200)
        [header] = self.set_cookie(first)
        self.assertTrue(header.startswith('aterus=' + self.phone + ';'), header)
        for flag in ('HttpOnly', 'SameSite=Strict', 'Path=/', 'Secure'):
            self.assertIn(flag, header)
        self.assertGreater(self.max_age(header), 29 * 86400)
        self.assertLessEqual(self.max_age(header), 30 * 86400)
        # Renewed just now: the next requests do not set it again.
        again = self.request('GET', '/api/state', cookie=self.phone, host=PUBLIC_HOST)
        self.assertEqual(self.set_cookie(again), [])

    def test_renewal_never_extends_past_ninety_days_from_pairing(self):
        digest = self.digest(self.phone)
        self.hub.execute('UPDATE devices SET created=?, renewed=? WHERE hash=?',
                         (time.time() - 89 * 86400, time.time() - 2 * 86400, digest))
        response = self.request('GET', '/api/state', cookie=self.phone)
        self.assertEqual(response.status, 200)
        [header] = self.set_cookie(response)
        self.assertLessEqual(self.max_age(header), 86400)
        self.hub.execute('UPDATE devices SET created=? WHERE hash=?', (time.time() - 91 * 86400, digest))
        self.assertEqual(self.request('GET', '/api/state', cookie=self.phone).status, 401)

    def test_devices_paired_before_the_created_column_use_the_recorded_start(self):
        digest = self.digest(self.phone)
        self.hub.execute("INSERT OR REPLACE INTO settings(key, value) VALUES('devices_created_since', ?)", (repr(time.time() - 91 * 86400),))
        self.hub.execute('UPDATE devices SET created=NULL WHERE hash=?', (digest,))
        self.assertEqual(self.request('GET', '/api/state', cookie=self.phone).status, 401)

    def test_failed_and_signed_out_requests_never_renew(self):
        stale = time.time() - 2 * 86400
        self.hub.execute('UPDATE devices SET renewed=?', (stale,))
        self.assertEqual(self.set_cookie(self.request('GET', '/api/state', cookie='not-a-device')), [])
        bad = self.request('GET', '/api/preview?id=missing&path=x', cookie=self.phone)
        self.assertGreaterEqual(bad.status, 400)
        self.assertEqual(self.set_cookie(bad), [])
        out = self.request('POST', '/api/logout', {}, cookie=self.phone)
        self.assertEqual(out.status, 200)
        self.assertFalse([h for h in self.set_cookie(out) if self.phone in h], 'signing out never re-sends the token')
        self.assertEqual(len(self.set_cookie(out)), 1, 'signing out clears the cookie in the browser')
        cleared = self.set_cookie(out)[0]
        self.assertTrue(cleared.startswith('aterus=;'), cleared)
        for flag in ('HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=0'):
            self.assertIn(flag, cleared)

    def test_renewal_is_due_once_even_for_requests_that_overlap(self):
        # Two requests read the same stale row: only the first may renew.
        row = self.hub.rows('SELECT * FROM devices WHERE hash=?', (self.digest(self.phone),))[0]
        row['renewed'] = time.time() - 2 * 86400
        self.assertTrue(self.hub.renewal(dict(row)))
        self.assertIsNone(self.hub.renewal(dict(row)), 'the database, not the stale row, decides')

    def test_idle_limit_still_applies_to_renewed_devices(self):
        self.hub.execute('UPDATE devices SET seen=?, renewed=? WHERE hash=?',
                         (time.time() - 31 * 86400, time.time(), self.digest(self.phone)))
        self.assertEqual(self.request('GET', '/api/state', cookie=self.phone).status, 401)


class SessionListContract(ContractCase):
    """The session list stays small: /api/state carries the active sessions and the 20 newest
    finished ones; older and archived sessions come a page at a time. Phones may rename and
    archive; only the owner may delete, and deleting removes Aterus's stored output only."""

    def add(self, sid, state='exited', age=0, cwd=None):
        self.hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                         (sid, 'claude', 'Title ' + sid, str(cwd or self.workspace), time.time() - age, state, 0, '', ''))
        return sid

    def state(self, cookie=None):
        response = self.request('GET', '/api/state', cookie=cookie or self.phone)
        self.assertEqual(response.status, 200)
        return response.json()

    def post(self, path, body, cookie=None):
        return self.request('POST', path, body, cookie=cookie or self.phone)

    def test_state_lists_active_sessions_and_the_twenty_newest_finished(self):
        for index in range(25):
            self.add('f%02d' % index, age=100 + index)
        self.add('r1', 'running', age=10000)
        self.add('v1', 'viewing', age=20000)
        data = self.state()
        ids = [session['id'] for session in data['sessions']]
        self.assertIn('r1', ids)
        self.assertIn('v1', ids)
        self.assertEqual([i for i in ids if i.startswith('f')], ['f%02d' % i for i in range(20)])
        self.assertIs(data['more_sessions'], True)
        self.assertEqual(data['archived_count'], 0)
        running = next(session for session in data['sessions'] if session['id'] == 'r1')
        self.assertIs(running['attention'], False)
        self.assertNotIn('attention', next(session for session in data['sessions'] if session['id'] == 'f00'))

    def test_older_and_archived_sessions_come_a_page_at_a_time(self):
        for index in range(45):
            self.add('f%02d' % index, age=100 + index)
        first = self.request('GET', '/api/sessions', cookie=self.phone).json()
        self.assertEqual([s['id'] for s in first['sessions']], ['f%02d' % i for i in range(20)])
        self.assertIs(first['more'], True)
        second = self.page(first['sessions'][-1])
        self.assertEqual([s['id'] for s in second['sessions']], ['f%02d' % i for i in range(20, 40)])
        third = self.page(second['sessions'][-1])
        self.assertEqual(len(third['sessions']), 5)
        self.assertIs(third['more'], False)
        self.assertEqual(self.post('/api/sessions/archive', {'id': 'f03'}).status, 200)
        archived = self.request('GET', '/api/sessions?archived=1', cookie=self.phone).json()
        self.assertEqual([s['id'] for s in archived['sessions']], ['f03'])
        for bad in ('abc', 'nan', 'inf', '-1', '1e999', '9' * 40):
            with self.subTest(before=bad):
                response = self.request('GET', '/api/sessions?before_id=f01&before=' + bad, cookie=self.phone)
                self.assertEqual((response.status, response.json()['code']), (400, 'INVALID_CURSOR'))
        for bad in ('', '../x', 'a' * 65, 'a%20b'):
            with self.subTest(before_id=bad):
                response = self.request('GET', '/api/sessions?before=100&before_id=' + bad, cookie=self.phone)
                self.assertEqual((response.status, response.json()['code']), (400, 'INVALID_CURSOR'))

    def page(self, last, archived=False):
        query = urllib.parse.urlencode({'before': repr(last['created']), 'before_id': last['id'], **({'archived': '1'} if archived else {})})
        response = self.request('GET', '/api/sessions?' + query, cookie=self.phone)
        self.assertEqual(response.status, 200)
        return response.json()

    def test_sessions_started_at_the_same_moment_are_never_skipped(self):
        moment = time.time() - 500
        for index in range(25):
            self.hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                             ('t%02d' % index, 'claude', 'Tie', str(self.workspace), moment, 'exited', 0, '', ''))
        first = self.request('GET', '/api/sessions', cookie=self.phone).json()
        second = self.page(first['sessions'][-1])
        ids = [s['id'] for s in first['sessions'] + second['sessions']]
        self.assertEqual(sorted(ids), ['t%02d' % i for i in range(25)])
        self.assertEqual(len(set(ids)), 25)

    def test_sessions_outside_the_workspace_are_never_listed(self):
        elsewhere = Path(self.temp.name) / 'elsewhere'
        elsewhere.mkdir()
        self.add('out', cwd=elsewhere)
        self.add('in')
        self.assertEqual([s['id'] for s in self.request('GET', '/api/sessions', cookie=self.phone).json()['sessions']], ['in'])
        self.assertNotIn('out', [s['id'] for s in self.state()['sessions']])
        outside = self.request('GET', '/api/session?id=out', cookie=self.phone)
        missing = self.request('GET', '/api/session?id=nope', cookie=self.phone)
        self.assertEqual((outside.status, outside.json()), (missing.status, missing.json()),
                         'another workspace\'s session looks the same as one that does not exist')

    def test_one_session_by_id(self):
        self.add('old', age=99999)
        response = self.request('GET', '/api/session?id=old', cookie=self.phone)
        self.assertEqual(response.status, 200)
        self.assertEqual(response.json()['title'], 'Title old')
        self.assertEqual(self.request('GET', '/api/session?id=missing', cookie=self.phone).status, 400)

    def test_phones_rename_a_session(self):
        self.add('s1')
        self.assertEqual(self.post('/api/sessions/rename', {'id': 's1', 'title': '  Fix the login bug  '}).status, 200)
        self.assertEqual(self.hub.session('s1')['title'], 'Fix the login bug')
        for title in ('', '   ', 'x' * 121, 'bad\x1b[31m', 'two\nlines', 7, None):
            with self.subTest(title=title):
                response = self.post('/api/sessions/rename', {'id': 's1', 'title': title})
                self.assertEqual((response.status, response.json()['code']), (400, 'INVALID_TITLE'))
        self.assertEqual(self.hub.session('s1')['title'], 'Fix the login bug')
        self.assertEqual(self.post('/api/sessions/rename', {'id': 'missing', 'title': 'x'}).status, 400)

    def test_archive_only_ended_sessions_and_restore(self):
        self.add('r1', 'running')
        self.add('e1')
        refused = self.post('/api/sessions/archive', {'id': 'r1'})
        self.assertEqual((refused.status, refused.json()['code']), (400, 'SESSION_ACTIVE'))
        self.assertEqual(self.post('/api/sessions/archive', {'id': 'e1'}).status, 200)
        data = self.state()
        self.assertNotIn('e1', [s['id'] for s in data['sessions']])
        self.assertEqual(data['archived_count'], 1)
        for bad in ('false', 0, None, []):
            with self.subTest(archived=bad):
                self.assertEqual(self.post('/api/sessions/archive', {'id': 'e1', 'archived': bad}).status, 400)
        self.assertEqual(self.post('/api/sessions/archive', {'id': 'e1', 'archived': False}).status, 200)
        data = self.state()
        self.assertIn('e1', [s['id'] for s in data['sessions']])
        self.assertEqual(data['archived_count'], 0)

    def test_owner_deletes_archived_sessions_and_their_output_only(self):
        self.add('e1')
        self.add('e2')
        log = self.hub.data / 'e1.log'
        log.write_bytes(b'output')
        project = self.workspace / 'keep.txt'
        project.write_text('project file')
        self.hub.execute("INSERT INTO session_kinds VALUES('e1','login')")
        not_archived = self.post('/api/sessions/delete', {'id': 'e1'}, cookie=self.owner)
        self.assertEqual((not_archived.status, not_archived.json()['code']), (400, 'NOT_ARCHIVED'))
        self.post('/api/sessions/archive', {'id': 'e1'})
        self.assertEqual(self.post('/api/sessions/delete', {'id': 'e1'}).status, 403, 'phones cannot delete')
        self.assertEqual(self.post('/api/sessions/delete', {'id': 'e1'}, cookie=self.owner).status, 200)
        self.assertFalse(log.exists())
        self.assertEqual(project.read_text(), 'project file')
        self.assertTrue(self.workspace.is_dir())
        for table, column in (('sessions', 'id'), ('session_kinds', 'session_id'), ('session_flags', 'session_id')):
            self.assertEqual(self.hub.rows('SELECT * FROM %s WHERE %s=?' % (table, column), ('e1',)), [], table)
        self.assertEqual(self.hub.session('e2')['id'], 'e2')
        self.assertEqual(self.post('/api/sessions/delete', {'id': 'e1'}, cookie=self.owner).status, 400)

    def test_a_running_session_is_never_deleted(self):
        self.add('r1', 'running')
        self.hub.execute("INSERT INTO session_flags(session_id, archived) VALUES('r1', 1)")
        response = self.post('/api/sessions/delete', {'id': 'r1'}, cookie=self.owner)
        self.assertEqual((response.status, response.json()['code']), (400, 'SESSION_ACTIVE'))
        self.assertEqual(self.hub.session('r1')['id'], 'r1')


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


class OriginCheckContract(ContractCase):
    """The host's own check of its new public address: public, and it gives nothing away."""

    def test_nothing_to_answer_is_a_plain_404(self):
        self.tunnel.answer_check.return_value = ''
        for body in ({}, {'nonce': ''}, {'nonce': 'a' * 32}, {'nonce': '../../etc/passwd'}, {'nonce': 17}):
            with self.subTest(body):
                response = self.request('POST', '/api/origin-check', body)
                self.assertEqual(response.status, 404)
                self.assertEqual(response.json()['code'], 'NOT_FOUND')

    def test_only_a_well_formed_proof_is_ever_sent(self):
        proof = 'b' * 64
        self.tunnel.answer_check.return_value = proof
        response = self.request('POST', '/api/origin-check', {'nonce': 'a' * 32})
        self.assertEqual(response.status, 200)
        self.assertEqual(response.json(), {'proof': proof})
        self.assertEqual(self.tunnel.answer_check.call_args.args, ('a' * 32,))
        # Anything that is not a 64-character hex proof is not sent at all.
        for bad in ('yes', True, 1, None, 'B' * 64, 'b' * 63, ['b' * 64], {'proof': 'b' * 64}):
            with self.subTest(bad):
                self.tunnel.answer_check.return_value = bad
                self.assertEqual(self.request('POST', '/api/origin-check', {'nonce': 'x'}).status, 404)

    def test_it_needs_no_device_but_keeps_every_other_guard(self):
        self.tunnel.answer_check.return_value = 'c' * 64
        # No cookie at all: this is asked from the internet before any device exists.
        self.assertEqual(self.request('POST', '/api/origin-check', {'nonce': 'x'}).status, 200)
        # Being public buys it nothing else. It is a public POST, so it travels the path the
        # server already guards, and every one of those guards still answers for it.
        self.assertEqual(self.request('POST', '/api/origin-check', {'nonce': 'x'},
                                      origin='https://elsewhere.example').status, 403)
        self.assertEqual(self.request('POST', '/api/origin-check', {'nonce': 'x'},
                                      host='somewhere.example').status, 403)
        self.assertEqual(self.request('POST', '/api/origin-check', {'nonce': 'x'},
                                      headers=(('Sec-Fetch-Site', 'cross-site'),)).status, 403)
        self.assertEqual(self.request('POST', '/api/origin-check', {'nonce': 'x'},
                                      content_type='text/plain').status, 400)
        # And there is no readable address to point a browser at.
        self.assertEqual(self.request('GET', '/api/origin-check?nonce=x').status, 401)


class LiveOutputContract(ContractCase):
    """/api/state says which kind of live output the connection the request came in on can
    carry. A Cloudflare Quick Tunnel holds a Server-Sent Events response until it closes."""

    QUICK = 'quick-fixture-address.trycloudflare.com'

    def live_output(self, **kwargs):
        response = self.request('GET', '/api/state', cookie=self.owner, **kwargs)
        self.assertEqual(response.status, 200)
        return response.json()['live_output']

    def test_this_computer_and_a_configured_origin_both_stream(self):
        self.assertEqual(self.live_output(), 'stream')
        self.assertEqual(self.live_output(host=PUBLIC_HOST), 'stream',
                         'a manually configured HTTPS origin is somebody else\'s proxy')

    def test_the_quick_tunnel_polls_and_only_the_quick_tunnel(self):
        self.change_origin('https://' + self.QUICK)
        self.addCleanup(self.change_origin, '')
        self.assertEqual(self.live_output(host=self.QUICK), 'poll')
        # The same host asked over loopback, and the configured origin, are unaffected.
        self.assertEqual(self.live_output(), 'stream')
        self.assertEqual(self.live_output(host=PUBLIC_HOST), 'stream')

    def test_a_withdrawn_tunnel_leaves_nothing_polling(self):
        self.change_origin('https://' + self.QUICK)
        self.assertEqual(self.live_output(host=self.QUICK), 'poll')
        self.change_origin('')
        # The address is not answered on at all once it is withdrawn.
        self.assertEqual(self.request('GET', '/api/state', cookie=self.owner, host=self.QUICK).status, 403)
        self.assertEqual(self.live_output(), 'stream')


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


class WorkspaceContract(ContractCase):
    """Phase 16: the owner's list of folders agents may use. Sessions run inside one and every
    file and folder API is bounded to the session's own workspace. Phones never see a path."""

    def setUp(self):
        super().setUp()
        self.other = Path(self.temp.name).resolve() / 'other'
        (self.other / 'src').mkdir(parents=True)
        (self.workspace / 'app').mkdir()
        (self.other / 'notes.txt').write_text('other notes')
        # A link inside the second workspace that points into the first.
        (self.other / 'jump').symlink_to(self.workspace / 'app', target_is_directory=True)
        # And one that points outside every workspace.
        (Path(self.temp.name) / 'secret').mkdir()
        (self.other / 'out').symlink_to(Path(self.temp.name) / 'secret', target_is_directory=True)

    def add(self, path, cookie=DEFAULT, **kwargs):
        return self.request('POST', '/api/workspaces/add', {'path': str(path)},
                            cookie=self.owner if cookie is DEFAULT else cookie, **kwargs)

    def added(self, path=None):
        response = self.add(path or self.other)
        self.assertEqual(response.status, 201, response.body)
        return response.json()['workspace']

    def state(self, cookie):
        response = self.request('GET', '/api/state', cookie=cookie)
        self.assertEqual(response.status, 200)
        return response

    def start(self, body, cookie=None):
        with patch.object(agents.shutil, 'which', return_value='/bin/echo'):
            return self.request('POST', '/api/sessions', {'agent': 'claude', **body}, cookie=cookie or self.phone)

    def paths(self):
        return [str(self.workspace), str(self.other), self.temp.name, str(Path(self.temp.name).resolve())]

    def assert_no_paths(self, response):
        for path in self.paths():
            self.assertNotIn(path.encode(), response.body, 'a phone never sees a full path')

    def wait_ended(self, sid):
        self.assertTrue(self.wait_for(lambda: sid not in self.hub.live, 5))

    def test_the_owner_adds_folders_and_phones_see_ids_and_names_only(self):
        entry = self.added()
        self.assertEqual((entry['name'], entry['path']), ('other', str(self.other)))
        owner = self.state(self.owner).json()
        self.assertEqual(sorted(item['name'] for item in owner['workspaces']), ['other', 'workspace'])
        self.assertEqual(owner['workspace'], str(self.workspace))
        self.assertTrue(all(Path(item['path']).is_absolute() for item in owner['workspaces']))
        phone = self.state(self.phone)
        self.assert_no_paths(phone)
        data = phone.json()
        self.assertNotIn('workspace', data)
        self.assertEqual({item['name'] for item in data['workspaces']}, {'workspace', 'other'})
        self.assertEqual(data['default_workspace'], [item['id'] for item in data['workspaces'] if item['default']][0])
        for item in data['workspaces']:
            self.assertEqual(set(item), {'id', 'name', 'pinned', 'used', 'default', 'missing'})

    def test_changing_the_list_is_the_owner_computers_alone(self):
        entry = self.added()
        for method, path, body in (('POST', '/api/workspaces/add', {'path': str(self.other)}),
                                   ('POST', '/api/workspaces/choose', {}),
                                   ('POST', '/api/workspaces/remove', {'id': entry['id']}),
                                   ('POST', '/api/workspaces/pin', {'id': entry['id'], 'pinned': True})):
            with self.subTest(path=path):
                self.assertEqual(self.request(method, path, body, cookie=self.phone).status, 403)
                self.assertEqual(self.request(method, path, body).status, 401)
        # The owner's own cookie from outside this computer (a proxy or the tunnel) cannot add.
        for headers in ((('X-Forwarded-For', '203.0.113.9'),), (('CF-Connecting-IP', '203.0.113.9'),),
                        (('Forwarded', 'for=203.0.113.9'),), (('Via', '1.1 proxy'),), (('X-Real-IP', '203.0.113.9'),),
                        (('X-Forwarded-Host', 'localhost'),), (('True-Client-IP', '203.0.113.9'),)):
            response = self.add(self.other / 'src', headers=headers)
            self.assertEqual((response.status, response.json()['code']), (400, 'LOCAL_ONLY'))
        self.assertEqual(len(self.hub.workspaces.list()), 2)

    def test_refused_folders_say_why_without_the_path(self):
        hidden = Path(self.temp.name) / '.hidden'
        hidden.mkdir()
        link = Path(self.temp.name) / 'link'
        link.symlink_to(self.other, target_is_directory=True)
        for path, code in ((self.hub.data, 'WORKSPACE_REFUSED'), (Path(self.temp.name), 'WORKSPACE_REFUSED'),
                           (hidden, 'WORKSPACE_REFUSED'), (link, 'WORKSPACE_REFUSED'), ('/', 'WORKSPACE_REFUSED'),
                           ('/etc', 'WORKSPACE_REFUSED'), ('relative', 'WORKSPACE_REFUSED'),
                           (self.other / 'gone', 'WORKSPACE_MISSING'), (self.other / 'notes.txt', 'WORKSPACE_MISSING')):
            with self.subTest(path=str(path)):
                response = self.add(path)
                self.assertEqual((response.status, response.json()['code']), (400, code))
        self.assertEqual(self.request('POST', '/api/workspaces/add', {'path': 7}, cookie=self.owner).json()['code'],
                         'WORKSPACE_REFUSED')

    def test_the_folder_dialog_adds_what_was_chosen(self):
        with patch('workspaces.choose_folder', return_value=str(self.other) + '/'):
            response = self.request('POST', '/api/workspaces/choose', {}, cookie=self.owner)
        self.assertEqual(response.status, 201, response.body)
        self.assertEqual(response.json()['workspace']['path'], str(self.other))
        with patch('workspaces.choose_folder', return_value=None):
            response = self.request('POST', '/api/workspaces/choose', {}, cookie=self.owner)
        self.assertEqual((response.status, response.json()['cancelled']), (200, True))
        with patch('workspaces.choose_folder', return_value=str(self.hub.data)):
            self.assertEqual(self.request('POST', '/api/workspaces/choose', {}, cookie=self.owner).json()['code'],
                             'WORKSPACE_REFUSED', 'a chosen folder passes the same checks')
        with patch.object(routes, 'PICKER', Mock(acquire=Mock(return_value=False))):
            self.assertEqual(self.request('POST', '/api/workspaces/choose', {}, cookie=self.owner).json()['code'],
                             'PICKER_OPEN')

    def test_pin_and_remove(self):
        entry = self.added()
        response = self.request('POST', '/api/workspaces/pin', {'id': entry['id'], 'pinned': True}, cookie=self.owner)
        self.assertEqual(response.json()['workspaces'][0]['id'], entry['id'])
        self.assertEqual(self.request('POST', '/api/workspaces/pin', {'id': entry['id'], 'pinned': 'yes'},
                                      cookie=self.owner).json()['code'], 'BAD_REQUEST')
        default = self.hub.workspaces.default_id
        self.assertEqual(self.request('POST', '/api/workspaces/remove', {'id': default}, cookie=self.owner).json()['code'],
                         'WORKSPACE_DEFAULT')
        response = self.request('POST', '/api/workspaces/remove', {'id': entry['id']}, cookie=self.owner)
        self.assertEqual(response.status, 200)
        self.assertEqual([item['id'] for item in response.json()['workspaces']], [default])
        self.assertEqual(self.request('POST', '/api/workspaces/remove', {'id': entry['id']}, cookie=self.owner).json()['code'],
                         'WORKSPACE_UNKNOWN')

    def test_a_phone_starts_a_session_by_workspace_and_folder(self):
        entry = self.added()
        response = self.start({'workspace': entry['id'], 'folder': 'src'})
        self.assertEqual(response.status, 201, response.body)
        self.assert_no_paths(response)
        session = response.json()
        self.assertEqual((session['workspace'], session['project'], session['folder']), (entry['id'], 'other', 'src'))
        self.assertNotIn('cwd', session)
        self.assertNotIn('root', session)
        self.wait_ended(session['id'])
        row = self.hub.session(session['id'])
        self.assertEqual((row['cwd'], row['root']), (str(self.other / 'src'), str(self.other)))
        self.assertIsNotNone(self.hub.workspaces.get(entry['id'])['used'], 'recently used')
        # The owner computer also gets the path.
        owner = self.request('GET', '/api/session?id=' + session['id'], cookie=self.owner).json()
        self.assertEqual(owner['cwd'], str(self.other / 'src'))
        for listing in (self.request('GET', '/api/sessions', cookie=self.phone), self.state(self.phone),
                        self.request('GET', '/api/session?id=' + session['id'], cookie=self.phone)):
            self.assert_no_paths(listing)

    def test_folders_outside_every_workspace_are_refused(self):
        entry = self.added()
        for body, code in (({'workspace': entry['id'], 'folder': '../workspace'}, 'BAD_REQUEST'),
                           ({'workspace': entry['id'], 'folder': 'jump'}, 'WORKSPACE_OUTSIDE'),
                           ({'workspace': 'unknown-id'}, 'WORKSPACE_UNKNOWN'),
                           ({'workspace': entry['id'], 'folder': 'gone'}, 'WORKSPACE_MISSING'),
                           ({'cwd': self.temp.name}, 'WORKSPACE_OUTSIDE'),
                           ({'cwd': 'relative/path'}, 'WORKSPACE_OUTSIDE'),
                           ({'cwd': str(self.other / 'out')}, 'WORKSPACE_OUTSIDE')):
            with self.subTest(body=body):
                response = self.start(body)
                self.assertEqual(response.status, 400, response.body)
                self.assertEqual(response.json()['code'], code)
        self.assertEqual(self.hub.rows('SELECT id FROM sessions'), [])

    def test_phones_get_the_folder_pickers_rules_for_a_full_path_too(self):
        for name in ('.ssh', 'node_modules', 'app/.git'):
            (self.workspace / name).mkdir(parents=True, exist_ok=True)
            with self.subTest(name=name):
                response = self.start({'cwd': str(self.workspace / name)})
                self.assertEqual((response.status, response.json()['code']), (400, 'BAD_REQUEST'))
                with patch.object(agents, 'native_sessions', return_value={'items': []}):
                    listed = self.request('GET', '/api/native-sessions?agent=claude&cwd='
                                          + urllib.parse.quote(str(self.workspace / name)), cookie=self.phone)
                self.assertEqual(listed.status, 400)
        response = self.start({'cwd': str(self.workspace / '.ssh')}, cookie=self.owner)
        self.assertEqual(response.status, 201, 'the owner computer may type any folder inside a workspace')
        self.wait_ended(response.json()['id'])
        response = self.start({'cwd': str(self.workspace / 'app')})
        self.assertEqual(response.status, 201, 'a visible folder by full path still works from a phone')
        self.wait_ended(response.json()['id'])

    def test_agent_error_text_never_carries_a_path(self):
        with patch.object(agents, 'available_models', return_value={'items': [], 'error': 'failed reading ' + str(self.workspace) + '/x'}):
            result = self.request('GET', '/api/models?agent=claude', cookie=self.phone).json()
        self.assertEqual(result['error'], 'The agent could not answer that.')
        with patch.object(agents, 'available_models', return_value={'items': [], 'error': 'Not signed in.'}):
            self.assertEqual(self.request('GET', '/api/models?agent=claude', cookie=self.phone).json()['error'], 'Not signed in.')

    def test_a_typed_path_belongs_to_the_deepest_workspace(self):
        inner = self.added(self.other / 'src')
        response = self.start({'cwd': str(self.other / 'src')}, cookie=self.owner)
        self.assertEqual(response.status, 201, response.body)
        self.assertEqual((response.json()['workspace'], response.json()['folder']), (inner['id'], ''))
        self.wait_ended(response.json()['id'])

    def test_files_folders_and_refs_stay_in_the_sessions_own_workspace(self):
        entry = self.added()
        sid = self.start({'workspace': entry['id']}).json()['id']
        self.wait_ended(sid)
        files = self.request('GET', '/api/files?id=' + sid, cookie=self.phone)
        self.assertEqual([item['path'] for item in files.json()], ['notes.txt'])
        refs = self.request('GET', '/api/refs?id=' + sid, cookie=self.phone).json()
        self.assertIn('src', json.dumps(refs))
        listing = self.request('GET', '/api/folders?workspace=' + entry['id'], cookie=self.phone).json()
        self.assertEqual([item['name'] for item in listing['folders']], ['src'], 'the link is not listed')
        self.assertEqual(self.request('GET', '/api/folders?workspace=' + entry['id'] + '&path=jump',
                                      cookie=self.phone).json()['code'], 'FILE_FORBIDDEN')
        self.assertEqual(self.request('GET', '/api/folders?workspace=nope', cookie=self.phone).json()['code'],
                         'WORKSPACE_UNKNOWN')
        default = self.request('GET', '/api/folders', cookie=self.phone).json()
        self.assertEqual([item['name'] for item in default['folders']], ['app'], 'no id: the default workspace')

    def test_removing_a_workspace_hides_its_sessions_until_added_again(self):
        entry = self.added()
        sid = self.start({'workspace': entry['id']}).json()['id']
        self.wait_ended(sid)
        self.request('POST', '/api/workspaces/remove', {'id': entry['id']}, cookie=self.owner)
        self.assertEqual(self.request('GET', '/api/session?id=' + sid, cookie=self.phone).json()['code'],
                         'SESSION_NOT_FOUND')
        self.assertEqual(self.request('GET', '/api/files?id=' + sid, cookie=self.phone).status, 400)
        self.assertNotIn(sid, [s['id'] for s in self.state(self.phone).json()['sessions']])
        self.added()
        self.assertEqual(self.request('GET', '/api/session?id=' + sid, cookie=self.phone).status, 200)

    def test_a_workspace_with_a_running_session_cannot_be_removed(self):
        entry = self.added()
        self.add_session('live', self.other)
        self.hub.execute("UPDATE sessions SET state='running' WHERE id='live'")
        self.hub.execute('INSERT INTO session_roots VALUES(?,?)', ('live', str(self.other)))
        response = self.request('POST', '/api/workspaces/remove', {'id': entry['id']}, cookie=self.owner)
        self.assertEqual(response.json()['code'], 'WORKSPACE_BUSY')
        self.assertTrue(self.hub.workspaces.allowed(str(self.other)))

    def test_sessions_from_before_workspaces_belong_to_the_default(self):
        sid = self.add_session('old', self.workspace / 'app')
        session = self.request('GET', '/api/session?id=' + sid, cookie=self.phone).json()
        self.assertEqual((session['workspace'], session['project'], session['folder']),
                         (self.hub.workspaces.default_id, 'workspace', 'app'))
        # A session whose folder is in another workspace but was recorded in the default one stays out.
        self.add_session('odd', self.other)
        self.assertEqual(self.request('GET', '/api/session?id=odd', cookie=self.phone).json()['code'], 'SESSION_NOT_FOUND')

    def test_handoff_stays_in_the_source_workspace(self):
        entry = self.added()
        sid = self.start({'workspace': entry['id'], 'folder': 'src'}).json()['id']
        self.wait_ended(sid)
        with patch.object(agents.shutil, 'which', return_value='/bin/echo'):
            response = self.request('POST', '/api/handoff', {'id': sid, 'agent': 'codex', 'context': 'Carry on'},
                                    cookie=self.phone)
        self.assertEqual(response.status, 201, response.body)
        self.assert_no_paths(response)
        target = response.json()
        self.assertEqual((target['workspace'], target['folder']), (entry['id'], 'src'))
        self.wait_ended(target['id'])

    def test_earlier_sessions_and_models_take_a_workspace_and_folder(self):
        entry = self.added()
        with patch.object(agents, 'native_sessions', return_value={'items': []}) as listed:
            response = self.request('GET', '/api/native-sessions?agent=claude&workspace=%s&folder=src' % entry['id'],
                                    cookie=self.phone)
        self.assertEqual(response.status, 200, response.body)
        self.assertEqual(listed.call_args[0][1], str(self.other / 'src'))
        with patch.object(agents, 'available_models', return_value={'items': []}) as models:
            self.request('GET', '/api/models?agent=claude&workspace=%s' % entry['id'], cookie=self.phone)
        self.assertEqual(models.call_args[0][1], str(self.other))
        outside = self.request('GET', '/api/native-sessions?agent=claude&cwd=' + urllib.parse.quote(self.temp.name),
                               cookie=self.phone)
        self.assertEqual(outside.json()['code'], 'WORKSPACE_OUTSIDE')

    def test_errors_never_carry_an_added_workspace_path(self):
        self.added()
        self.assertIn(str(self.other), self.hub.private_paths())


class RefsContract(ContractCase):
    """GET /api/refs and /api/refs/search: names and kinds inside the session folder, never contents."""

    def setUp(self):
        super().setUp()
        root = self.workspace / 'proj'
        for name in ('app/src', 'docs', '.git', 'node_modules/pkg', 'Zeta'):
            (root / name).mkdir(parents=True, exist_ok=True)
        for name, text in (('readme.md', 'hello'), ('app/src/index.ts', 'x'), ('app/src/my file.ts', 'x'),
                           ('docs/guide.md', 'x'), ('.env', 'SECRET=1'), ('server.pem', 'k'), ('id_rsa', 'k'),
                           ('id_ed25519.pub', 'k'), ('Credentials.json', 'k'), ('secrets.yaml', 'k'),
                           ('vault.kdbx', 'k'), ('cert.P12', 'k'), ('notes.txt', 'plain')):
            (root / name).write_text(text)
        (root / 'link-file').symlink_to(root / 'readme.md')
        (root / 'link-dir').symlink_to(Path(self.temp.name), target_is_directory=True)
        (root / 'evil‮txt.md').write_text('x')
        for name in ('next\u0085line.md', 'para\u2029graph.md', 'key.ppk', 'deploy.tfstate', 'prod.env', 'service-account-1.json'):
            (root / name).write_text('x')
        os.mkfifo(root / 'pipe')
        (self.workspace / 'outside.txt').write_text('not in the session folder')
        self.sid = self.add_session('r1', root)

    def refs(self, path=None, cursor=None, sid=None, cookie=DEFAULT, host=None):
        query = {'id': sid or self.sid}
        if path is not None:
            query['path'] = path
        if cursor is not None:
            query['cursor'] = cursor
        return self.request('GET', '/api/refs?' + urllib.parse.urlencode(query), host=host,
                            cookie=self.phone if cookie is DEFAULT else cookie)

    def search(self, q, sid=None, cookie=DEFAULT):
        query = urllib.parse.urlencode({'id': sid or self.sid, 'q': q})
        return self.request('GET', '/api/refs/search?' + query, cookie=self.phone if cookie is DEFAULT else cookie)

    def test_lists_folders_first_then_files_names_and_kinds_only(self):
        response = self.refs()
        self.assertEqual(response.status, 200)
        data = response.json()
        self.assertEqual((data['path'], data['parent'], data['next'], data['truncated']), ('', None, None, False))
        self.assertEqual([(e['name'], e['kind']) for e in data['entries']],
                         [('app', 'dir'), ('docs', 'dir'), ('Zeta', 'dir'), ('notes.txt', 'file'), ('readme.md', 'file')])
        for entry in data['entries']:
            self.assertEqual(set(entry), {'name', 'path', 'kind'})
        self.assertNotIn(b'hello', response.body, 'never file contents')
        self.assertNotIn(str(self.workspace).encode(), response.body, 'no absolute paths')
        self.assertNotIn(b'outside.txt', response.body, 'only the session folder')

    def test_nested_paths_and_spaces(self):
        data = self.refs('app/src').json()
        self.assertEqual((data['path'], data['parent']), ('app/src', 'app'))
        self.assertEqual(data['entries'], [{'name': 'index.ts', 'path': 'app/src/index.ts', 'kind': 'file'},
                                           {'name': 'my file.ts', 'path': 'app/src/my file.ts', 'kind': 'file'}])

    def test_escapes_links_and_missing_folders_are_refused(self):
        for path in ('..', '../x', '/etc', '.git', 'node_modules', 'app/../..', 'a\x00b'):
            with self.subTest(path=path):
                self.assertEqual(self.refs(path).status, 400)
        self.assertEqual(self.refs('link-dir').json()['code'], 'FILE_FORBIDDEN')
        self.assertEqual(self.refs('missing').json()['code'], 'FILE_NOT_FOUND')
        self.assertEqual(self.refs('readme.md').json()['code'], 'FILE_NOT_FOUND')

    def test_paging_is_stable_and_cursors_cannot_be_forged(self):
        many = self.workspace / 'proj' / 'many'
        many.mkdir()
        for index in range(250):
            (many / ('f%03d.txt' % index)).write_text('')
        first = self.refs('many').json()
        self.assertEqual(len(first['entries']), 200)
        self.assertTrue(first['next'])
        second = self.refs('many', first['next']).json()
        self.assertEqual([e['name'] for e in second['entries']], ['f%03d.txt' % i for i in range(200, 250)])
        self.assertIsNone(second['next'])
        offset, _, signature = first['next'].partition('.')
        for forged in ('\u0661\u0662.' + signature, str(int(offset) + 10) + '.' + signature, offset + '.' + '0' * len(signature), 'abc', '9' * 80):
            with self.subTest(cursor=forged[:20]):
                response = self.refs('many', forged)
                self.assertEqual((response.status, response.json()['code']), (400, 'INVALID_CURSOR'))
        self.assertEqual(self.refs('', first['next']).json()['code'], 'INVALID_CURSOR', 'a cursor is bound to its folder')
        other = self.add_session('r2', self.workspace / 'proj')
        self.assertEqual(self.refs('many', first['next'], sid=other).json()['code'], 'INVALID_CURSOR', 'and to its session')

    def test_search_matches_relative_paths_and_respects_filters(self):
        data = self.search('INDEX').json()
        self.assertEqual(data, {'matches': [{'path': 'app/src/index.ts', 'kind': 'file'}], 'partial': False})
        names = [m['path'] for q in ('en', 'em', 'rs', 'id', 'ed', 'cr', 'se', 'va', 'ce', 'li', 'pi', 'no', 'ev', 'gu', 'my') for m in self.search(q).json()['matches']]
        for hidden in ('.env', 'server.pem', 'id_rsa', 'id_ed25519', 'Credentials', 'secrets.yaml', 'vault.kdbx',
                       'cert.P12', 'link-file', 'link-dir', 'pipe', 'node_modules', 'evil'):
            self.assertFalse(any(hidden in name for name in names), hidden)
        self.assertIn('docs/guide.md', names)
        self.assertIn('app/src/my file.ts', names)
        # Names match, so a folder's name does not pull in everything below it; a / searches paths.
        self.assertEqual([m['path'] for m in self.search('app').json()['matches']], ['app'])
        self.assertEqual([m['path'] for m in self.search('src/in').json()['matches']], ['app/src/index.ts'])

    def test_search_stops_at_its_limits(self):
        with patch('hub.REF_SEARCH_HITS', 2):
            data = self.search('.t').json()
        self.assertEqual(len(data['matches']), 2)
        self.assertTrue(data['partial'])
        with patch('hub.REF_SEARCH_FOLDERS', 1):
            self.assertTrue(self.search('guide').json()['partial'])
        with patch('hub.REF_SEARCH_SECONDS', 0):
            self.assertTrue(self.search('guide').json()['partial'])

    def test_search_text_is_checked(self):
        for q in ('', 'a', 'x' * 101, 'a\nb', 'a\x00'):
            with self.subTest(q=q[:10]):
                response = self.search(q)
                self.assertEqual((response.status, response.json()['code']), (400, 'INVALID_QUERY'))

    def test_access_and_missing_session_folder(self):
        self.assertEqual(self.refs(cookie=self.owner).status, 200)
        self.assertEqual(self.refs(cookie=None).status, 401)
        self.assertEqual(self.search('read', cookie=None).status, 401)
        self.assertEqual(self.refs(host='evil.example').status, 403)
        self.assertEqual(self.refs(sid='nope').json()['code'], 'SESSION_NOT_FOUND')
        self.assertEqual(self.search('read', sid='nope').json()['code'], 'SESSION_NOT_FOUND')
        gone = self.add_session('gone', self.workspace / 'deleted')
        self.assertEqual(self.refs(sid=gone).json()['code'], 'WORKSPACE_MISSING')
        self.assertEqual(self.search('read', sid=gone).json()['code'], 'WORKSPACE_MISSING')

    def test_windows_uses_the_file_access_error(self):
        session = self.hub.session(self.sid)
        with patch('os.name', 'nt'):
            with self.assertRaises(ValueError) as listing:
                self.hub.list_refs(session, '', 0)
            with self.assertRaises(ValueError) as found:
                self.hub.search_refs(session, 'read')
        self.assertIn('Windows', str(listing.exception))
        self.assertEqual(str(listing.exception), str(found.exception))


class SignalContract(ContractCase):
    """Question signals: the owner switches them per agent; any device reads who needs an answer."""

    def test_owner_switches_signals_per_agent(self):
        state = self.request('GET', '/api/state', cookie=self.owner).json()
        self.assertEqual(state['agent_signals'], {'codex': False, 'gemini': False, 'claude': False})
        self.assertNotIn('agent_signals', self.request('GET', '/api/state', cookie=self.phone).json(), 'phones do not see the switches')
        response = self.request('POST', '/api/agent-signals', {'agent': 'gemini', 'enabled': True}, cookie=self.owner)
        self.assertEqual(response.status, 200)
        self.assertEqual(response.json(), {'codex': False, 'gemini': True, 'claude': False})
        for body in ({'agent': 'kiro', 'enabled': True}, {'agent': 'codex', 'enabled': 'yes'}, {'agent': 'codex'}):
            with self.subTest(body=body):
                self.assertEqual(self.request('POST', '/api/agent-signals', body, cookie=self.owner).status, 400)
        denied = self.request('POST', '/api/agent-signals', {'agent': 'codex', 'enabled': True}, cookie=self.phone)
        self.assertEqual((denied.status, denied.json()['code']), (403, 'OWNER_ONLY'))

    def test_state_and_attention_name_the_question_but_never_quote_it(self):
        sid = self.add_session('q1')
        self.hub.execute("UPDATE sessions SET agent='codex', state='running' WHERE id='q1'")
        self.hub.live[sid] = object()
        try:
            def listed():
                body = self.request('GET', '/api/state', cookie=self.phone)
                return next(item for item in body.json()['sessions'] if item['id'] == sid), body.body
            session, _ = listed()
            self.assertEqual(session['question'], '')
            self.assertIs(session['attention'], False)
            (self.hub.data / 'q1.log').write_bytes(b'$ deploy --prod\r\nWould you like to run the following command?\r\n')
            session, body = listed()
            self.assertEqual(session['question'], 'codex-command', 'the fixed id of the question asked')
            self.assertIs(session['attention'], True)
            self.assertNotIn(b'deploy --prod', body, 'the question and the output stay on this computer')
            waiting = self.request('GET', '/api/attention', cookie=self.phone)
            self.assertEqual([(item['id'], item['question']) for item in waiting.json()['sessions']],
                             [(sid, 'codex-command')])
            self.assertNotIn(b'deploy --prod', waiting.body)
        finally:
            self.hub.live.pop(sid, None)

    def test_attention_lists_running_sessions_waiting_for_an_answer(self):
        sid = self.add_session('a1')
        self.hub.execute("UPDATE sessions SET agent='codex', state='running' WHERE id='a1'")
        self.hub.live[sid] = object()
        try:
            self.assertEqual(self.request('GET', '/api/attention', cookie=self.phone).json(), {'sessions': []})
            self.hub.signal_sessions[sid] = {'agent': 'codex', 'events': None, 'offset': 0, 'carry': b'', 'files': []}
            self.hub.signal_output(sid, b'\x1b]9;Approval requested: rm build\x07')
            data = self.request('GET', '/api/attention', cookie=self.phone).json()
            self.assertEqual([(s['id'], s['agent'], s['kind']) for s in data['sessions']], [('a1', 'codex', 'question')])
            self.assertIsInstance(data['sessions'][0]['since'], float)
            self.assertNotIn(b'rm build', self.request('GET', '/api/attention', cookie=self.phone).body, 'never the question text')
            self.assertEqual(self.request('GET', '/api/attention', cookie=None).status, 401)
        finally:
            self.hub.live.pop(sid, None)


class PushContract(ContractCase):
    """Push to iPhone: each device manages only its own subscription, with checked endpoints
    and keys; revoke and sign-out remove it."""

    def setUp(self):
        super().setUp()
        import push
        if not push.available():
            self.skipTest('cryptography is not installed')
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        point = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        self.keys = {'p256dh': push.b64e(point), 'auth': push.b64e(os.urandom(16))}
        self.sent = []
        self.hub.push_sender = lambda endpoint, body, headers: self.sent.append(endpoint) or 201
        self.hub.push_async = False

    def subscribe(self, cookie, endpoint='https://web.push.apple.com/abc', keys=None):
        return self.request('POST', '/api/push/subscribe', {'endpoint': endpoint, 'keys': keys or self.keys},
                            cookie=cookie, host=PUBLIC_HOST)

    def test_state_and_subscribe(self):
        state = self.request('GET', '/api/push', cookie=self.phone).json()
        self.assertEqual((state['available'], state['subscribed'], state['show_text']), (True, False, False))
        self.assertEqual(len(base64.urlsafe_b64decode(state['key'] + '=')), 65)
        self.assertEqual(self.request('GET', '/api/push').status, 401)
        response = self.subscribe(self.phone)
        self.assertEqual((response.status, response.json()['subscribed']), (200, True))
        rows = self.hub.rows('SELECT origin FROM push_subscriptions')
        self.assertEqual(rows, [{'origin': PUBLIC_ORIGIN}], 'the checked page origin is kept')
        self.assertFalse(self.request('GET', '/api/push', cookie=self.owner).json()['subscribed'], 'per device')

    def test_bad_subscriptions_are_refused(self):
        cases = [
            ({'endpoint': 'https://evil.example/x', 'keys': self.keys}, 'PUSH_ENDPOINT_REJECTED'),
            ({'endpoint': 'https://127.0.0.1/x', 'keys': self.keys}, 'PUSH_ENDPOINT_REJECTED'),
            ({'endpoint': 'https://web.push.apple.com/abc', 'keys': {'p256dh': 'x', 'auth': self.keys['auth']}}, 'PUSH_KEYS_INVALID'),
            ({'endpoint': 'https://web.push.apple.com/abc', 'keys': 'nope'}, 'PUSH_KEYS_INVALID'),
            ({'endpoint': 'https://web.push.apple.com/abc'}, 'PUSH_KEYS_INVALID'),
        ]
        for body, code in cases:
            with self.subTest(code=code, body=str(body)[:60]):
                response = self.request('POST', '/api/push/subscribe', body, cookie=self.phone, host=PUBLIC_HOST)
                self.assertEqual((response.status, response.json()['code']), (400, code))
        self.assertEqual(self.hub.rows('SELECT * FROM push_subscriptions'), [])

    def test_settings(self):
        refused = self.request('POST', '/api/push/settings', {'show_text': True}, cookie=self.phone)
        self.assertEqual((refused.status, refused.json()['code']), (400, 'PUSH_NOT_SUBSCRIBED'))
        self.subscribe(self.phone)
        body = {'show_text': True, 'quiet_start': 1320, 'quiet_end': 420, 'tz': -330}
        state = self.request('POST', '/api/push/settings', body, cookie=self.phone).json()
        self.assertEqual((state['show_text'], state['quiet_start'], state['quiet_end']), (True, 1320, 420))
        bad = self.request('POST', '/api/push/settings', dict(body, quiet_end=1320), cookie=self.phone)
        self.assertEqual((bad.status, bad.json()['code']), (400, 'PUSH_SETTINGS_INVALID'))

    def test_test_alerts_are_limited(self):
        self.subscribe(self.phone)
        for _ in range(3):
            self.assertEqual(self.request('POST', '/api/push/test', {}, cookie=self.phone).status, 200)
        limited = self.request('POST', '/api/push/test', {}, cookie=self.phone)
        self.assertEqual((limited.status, limited.json()['code']), (429, 'PUSH_TEST_LIMIT'))
        self.assertEqual(self.sent, ['https://web.push.apple.com/abc'] * 3)

    def test_revoke_and_sign_out_remove_the_subscription(self):
        self.subscribe(self.phone)
        phone = self.hub.device(self.phone)['hash']
        self.assertEqual(self.request('POST', '/api/revoke', {'hash': phone}, cookie=self.owner).status, 200)
        self.assertEqual(self.hub.rows('SELECT * FROM push_subscriptions'), [])
        self.subscribe(self.owner, 'https://fcm.googleapis.com/fcm/send/x')
        self.assertEqual(self.request('POST', '/api/logout', {}, cookie=self.owner).status, 200)
        self.assertEqual(self.hub.rows('SELECT * FROM push_subscriptions'), [])

    def test_unsubscribe(self):
        self.subscribe(self.phone)
        state = self.request('POST', '/api/push/unsubscribe', {}, cookie=self.phone).json()
        self.assertFalse(state['subscribed'])


class NativeSessionContract(ContractCase):
    """Earlier sessions reach a phone as ids, times, an open flag and a name the user gave:
    never a folder path, a model-written title or conversation text."""

    def test_only_listed_fields_reach_a_phone(self):
        import agents
        leaky = {'supported': True, 'error': '', 'items': [
            {'id': 'a', 'updated': 5.0, 'active': True, 'name': 'Mine', 'cwd': '/Users/someone/secret',
             'title': 'Model title', 'path': '/Users/someone/.claude/x.jsonl', 'text': 'hello'},
            {'id': 'latest', 'latest': True}, 'not a dict']}
        with patch.object(agents, 'native_sessions', return_value=leaky) as listed:
            response = self.request('GET', '/api/native-sessions?agent=claude', cookie=self.phone, host=PUBLIC_HOST)
        self.assertEqual(response.status, 200)
        self.assertEqual(response.json()['sessions'], [
            {'id': 'a', 'updated': 5.0, 'active': True, 'name': 'Mine'}, {'id': 'latest', 'latest': True}])
        self.assertNotIn('/Users/someone', response.body.decode())
        self.assertEqual(listed.call_args[0][1], str(self.hub.workspace), 'the folder stays inside the workspace')

    def test_a_folder_outside_the_workspace_is_refused(self):
        import agents
        with patch.object(agents, 'native_sessions') as listed:
            response = self.request('GET', '/api/native-sessions?agent=claude&cwd=/etc', cookie=self.phone, host=PUBLIC_HOST)
        self.assertEqual(response.status, 400)
        listed.assert_not_called()


class ContextContract(ContractCase):
    """Portable context: a phone may build, save, download and hand off a context (D3-2);
    only the owner deletes one. Secrets and paths never leave the host, and the agent's file is
    read only from aterus-context/, never through a link."""

    def setUp(self):
        super().setUp()
        self.folder = self.workspace / 'app'
        self.folder.mkdir()
        self.sid = self.add_session('s1', self.folder)
        self.token = 'ghp_' + 'A1b2C3d4' * 4 + 'E5f6'
        (self.hub.data / 's1.log').write_bytes(('Working in ' + str(self.folder) + '/src/a.ts\r\nGITHUB_TOKEN='
                                                 + self.token + '\r\n').encode())
        (self.folder / 'notes.md').write_text('changed')

    def draft(self, cookie=None, **body):
        return self.request('POST', '/api/context/draft', {'id': self.sid, 'sections': ['goal', 'state', 'files', 'next'],
                                                           'budget': 4000, **body}, cookie=cookie or self.phone)

    def test_build_preview_save_download(self):
        response = self.draft()
        self.assertEqual(response.status, 200)
        result = response.json()
        text = response.body.decode()
        self.assertNotIn(self.token, text)
        self.assertNotIn(str(self.workspace), text)
        self.assertIn('Working in src/a.ts', result['context']['state'])
        self.assertEqual(result['context']['files_touched'], [{'path': 'notes.md', 'change': 'changed'}])
        self.assertEqual(result['context']['redactions'], {'count': 1, 'kinds': ['github-pat']})
        self.assertIn('aterus-context/' + result['draft'] + '.json', result['ask_prompt'])

        saved = self.request('POST', '/api/context/save', {'draft': result['draft'], 'goal': 'Ship ' + self.token,
                                                           'next_steps': ['Test']}, cookie=self.phone).json()
        self.assertEqual(saved['context']['goal'], 'Ship [REDACTED: github-pat]')
        self.assertEqual(saved['context']['redactions']['count'], 2)
        listed = self.request('GET', '/api/context?id=s1', cookie=self.phone).json()['contexts']
        self.assertEqual([item['id'] for item in listed], [saved['id']])
        download = self.request('GET', '/api/context/file?id=' + saved['id'], cookie=self.phone)
        self.assertEqual(download.status, 200)
        self.assertEqual(download.headers['Content-Disposition'], 'attachment; filename="aterus-context-%s.json"' % saved['id'])
        self.assertEqual(json.loads(download.body)['next_steps'], ['Test'])
        self.assertEqual(self.request('POST', '/api/context/save', {'draft': result['draft']}, cookie=self.phone).json()['code'],
                         'CONTEXT_NOT_FOUND', 'a draft is saved once')

        self.assertEqual(self.request('POST', '/api/context/delete', {'id': saved['id']}, cookie=self.phone).status, 403)
        self.assertEqual(self.request('POST', '/api/context/delete', {'id': saved['id']}, cookie=self.owner).status, 200)
        self.assertEqual(self.request('GET', '/api/context?id=s1', cookie=self.phone).json()['contexts'], [])

    def test_bad_requests(self):
        self.assertEqual(self.draft(budget=5).status, 400)
        self.assertEqual(self.draft(sections=['everything']).status, 400)
        self.assertEqual(self.draft(id='nope').status, 400)
        response = self.request('GET', '/api/context/file?id=../../aterus.db', cookie=self.phone)
        self.assertEqual(response.json()['code'], 'CONTEXT_NOT_FOUND')

    def test_merge_what_the_agent_wrote(self):
        result = self.draft().json()
        merge = lambda: self.request('POST', '/api/context/merge', {'draft': result['draft']}, cookie=self.phone)
        self.assertEqual(merge().json()['code'], 'CONTEXT_NOT_FOUND')
        (self.folder / 'aterus-context').mkdir()
        target = self.folder / 'aterus-context' / (result['draft'] + '.json')
        target.write_text(json.dumps({'goal': 'Fix login', 'decisions': [{'what': 'use ' + self.token, 'why': 'x'}],
                                      'next_steps': ['Ship']}))
        merged = merge().json()['context']
        self.assertEqual((merged['goal'], merged['next_steps']), ('Fix login', ['Ship']))
        self.assertNotIn(self.token, json.dumps(merged))
        self.assertFalse(target.exists(), "the agent's own unredacted file is removed once read")
        secret = self.workspace / 'secret.json'
        secret.write_text(json.dumps({'goal': 'from elsewhere'}))
        target.symlink_to(secret)
        self.assertEqual(merge().json()['code'], 'CONTEXT_INVALID')
        target.unlink()
        target.write_text('[' * 50000)
        self.assertEqual(merge().json()['code'], 'CONTEXT_INVALID')

    def test_handoff_with_a_saved_context(self):
        draft = self.draft().json()['draft']
        cid = self.request('POST', '/api/context/save', {'draft': draft}, cookie=self.phone).json()['id']
        started = []
        self.hub.start = lambda request, **kwargs: started.append(request) or {'id': 'target1', 'agent': request['agent']}
        response = self.request('POST', '/api/handoff', {'id': 's1', 'agent': 'codex', 'context_id': cid}, cookie=self.phone)
        self.assertEqual(response.status, 201, response.body)
        target = response.json()
        self.assertRegex(target['context_path'], r'^aterus-context/\d{4}-\d{2}-\d{2}-test-[0-9a-f]{6}\.json$')
        self.assertTrue((self.folder / target['context_path']).is_file())
        self.assertTrue(target['gitignore_hint'])
        self.assertIn(target['context_path'], target['handoff_prompt'])
        self.assertIn('CONTEXT LOADED', target['handoff_prompt'])
        self.assertEqual(started[0]['cwd'], str(self.folder))
        self.assertEqual(target['context'], 'waiting')
        self.assertEqual(self.hub.context_status('target1'), 'waiting')
        self.hub.context_watch['target1']['since'] -= 600
        self.assertEqual(self.hub.context_status('target1'), 'waiting', 'nothing sent yet: still waiting')
        self.hub.context_watch['target1']['sent'] = True
        self.assertEqual(self.hub.context_status('target1'), 'unconfirmed')
        self.hub.context_output('target1', b'\x1b[1mCONTEXT LOADED: Test\x1b[0m')
        self.assertEqual(self.hub.context_status('target1'), 'loaded')

        inline = self.request('POST', '/api/handoff', {'id': 's1', 'agent': 'codex', 'context_id': cid, 'inline': True},
                              cookie=self.phone).json()
        self.assertIsNone(inline['context_path'])
        self.assertIn('"schema": "aterus.context"', inline['handoff_prompt'])
        # The old form, instructions only, still works.
        old = self.request('POST', '/api/handoff', {'id': 's1', 'agent': 'codex', 'context': 'Carry on'}, cookie=self.phone)
        self.assertEqual(old.status, 201)
        self.assertIn('Carry on', old.json()['handoff_prompt'])

    def test_no_project_copy_is_left_when_the_target_cannot_start(self):
        draft = self.draft().json()['draft']
        cid = self.request('POST', '/api/context/save', {'draft': draft}, cookie=self.phone).json()['id']

        def refuse(request, **kwargs):
            raise ApiError('Twelve sessions are running, the most Aterus allows. End one to start another.', 'SESSION_LIMIT')
        self.hub.start = refuse
        response = self.request('POST', '/api/handoff', {'id': 's1', 'agent': 'codex', 'context_id': cid}, cookie=self.phone)
        self.assertEqual(response.json()['code'], 'SESSION_LIMIT')
        self.assertEqual(os.listdir(self.folder / 'aterus-context'), [])

    def test_deleting_the_session_deletes_its_contexts(self):
        draft = self.draft().json()['draft']
        self.request('POST', '/api/context/save', {'draft': draft}, cookie=self.phone)
        self.hub.execute('INSERT INTO session_flags(session_id, archived) VALUES(?,1)', ('s1',))
        self.assertEqual(self.request('POST', '/api/sessions/delete', {'id': 's1'}, cookie=self.owner).status, 200)
        self.assertEqual(os.listdir(self.hub.data / 'contexts'), [])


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

    def test_a_configured_address_does_not_take_over_while_a_tunnel_is_being_checked(self):
        """A quick tunnel being checked is the live attempt. If the configured address stood in
        for it here, the computer would call itself ready and offer a QR code for the wrong one."""
        self.server.manual_origin = 'https://configured.example'
        for state in ('starting', 'verifying', 'ready'):
            with self.subTest(state):
                self.tunnel.status.return_value = {'state': state, 'installed': True, 'message': 'Working on it.'}
                connection = self.request('GET', '/api/connect', cookie=self.owner).json()['connection']
                self.assertEqual(connection['state'], state)
        # Once the attempt is over, the configured address is the one on offer again.
        for state in ('stopped', 'failed'):
            with self.subTest(state):
                self.tunnel.status.return_value = {'state': state, 'installed': True, 'message': 'Stopped.'}
                body = self.request('GET', '/api/connect', cookie=self.owner).json()
                self.assertEqual(body['connection']['state'], 'configured')
                self.assertEqual(body['connection']['origin'], 'https://configured.example')


class OwnerOnlyContract(ContractCase):
    """Invariant 6: owner actions refuse paired phones (403) and strangers (401)."""

    def test_owner_only_routes(self):
        for method, path, body in OWNER_ONLY:
            with self.subTest(path=path):
                self.assertEqual(self.request(method, path, body, cookie=self.phone).status, 403)
                self.assertEqual(self.request(method, path, body).status, 401)
        self.tunnel.start.assert_not_called()
        self.tunnel.stop.assert_not_called()


class RelaySetting(ContractCase):
    """The address of your own relay Worker: owner only, stored, and it dials nothing."""

    def test_an_address_is_stored_and_shown_back_to_the_owner_only(self):
        response = self.request('POST', '/api/relay', {'relay': 'https://relay.example.workers.dev'}, cookie=self.owner)
        self.assertEqual(response.status, 200)
        self.assertEqual(response.json(), {'relay': 'https://relay.example.workers.dev'})
        owner_state = self.request('GET', '/api/state', cookie=self.owner).json()
        self.assertEqual(owner_state['relay'], 'https://relay.example.workers.dev')
        # A phone is told nothing about where this computer would dial out to.
        self.assertNotIn('relay', self.request('GET', '/api/state', cookie=self.phone).json())

    def test_an_address_can_be_cleared(self):
        self.request('POST', '/api/relay', {'relay': 'https://relay.example.workers.dev'}, cookie=self.owner)
        self.assertEqual(self.request('POST', '/api/relay', {'relay': ''}, cookie=self.owner).json(), {'relay': ''})
        self.assertEqual(self.request('GET', '/api/state', cookie=self.owner).json()['relay'], '')

    def test_a_refused_address_is_not_stored(self):
        self.request('POST', '/api/relay', {'relay': 'https://relay.example.workers.dev'}, cookie=self.owner)
        for bad in ('http://relay.example.com', 'https://relay.example.com/r/abc', 'https://localhost'):
            with self.subTest(bad):
                response = self.request('POST', '/api/relay', {'relay': bad}, cookie=self.owner)
                self.assertEqual(response.status, 400)
                self.assertEqual(response.json()['code'], 'RELAY_ADDRESS_INVALID')
        self.assertEqual(self.request('GET', '/api/state', cookie=self.owner).json()['relay'],
                         'https://relay.example.workers.dev', 'the address that was already there is untouched')

    def test_storing_an_address_starts_nothing(self):
        """An address is an address. Phone access still waits for an explicit choice."""
        self.request('POST', '/api/relay', {'relay': 'https://relay.example.workers.dev'}, cookie=self.owner)
        self.tunnel.start.assert_not_called()


class RouteTableContract(unittest.TestCase):
    """Every route declares access; owner routes match the contract list exactly."""

    def test_owner_routes_match_contract(self):
        import routes
        declared = {(item.method, item.path) for item in routes.ROUTES.values() if item.access == 'owner'}
        expected = {(method, path.split('?')[0]) for method, path, _ in OWNER_ONLY}
        self.assertEqual(declared, expected)

    def test_public_routes_are_only_bootstrap_pairing_and_the_address_check(self):
        import routes
        public = {(item.method, item.path) for item in routes.ROUTES.values() if item.access == 'public'}
        # Every one of these is a POST, so the only unpaired way into this server stays the one
        # the central check already guards; no GET under /api/ is ever reachable without a device.
        # /api/origin-check is the host asking its own new public address whether it reaches this
        # computer: without the exact pending nonce it is a 404, and the proof it sends back is an
        # HMAC under a secret that never leaves the process.
        self.assertEqual(public, {('POST', '/api/bootstrap'), ('POST', '/api/pair'),
                                  ('POST', '/api/pair-request'), ('POST', '/api/pair-status'),
                                  ('POST', '/api/origin-check')})
        self.assertEqual({item.method for item in routes.ROUTES.values() if item.access == 'public'},
                         {'POST'})

    def test_route_requires_declared_access(self):
        import routes
        for access in ('', 'admin', None):
            with self.assertRaises(ValueError):
                routes.route('GET', '/api/never-registered', access)
        self.assertNotIn(('GET', '/api/never-registered'), routes.ROUTES)


class StreamCase(ContractCase):
    """Helpers for live output streams: a session log, a raw SSE client and an event reader."""

    def setUp(self):
        super().setUp()
        self.server.stream_heartbeat = .2
        self.server.write_timeout = 1

    def log(self, sid, data, mode='ab'):
        with open(self.hub.data / (sid + '.log'), mode) as stream:
            stream.write(data)
        self.hub.output_changed()

    def running(self, sid='s1', cwd=None):
        self.add_session(sid, cwd)
        self.hub.execute("UPDATE sessions SET state='running' WHERE id=?", (sid,))
        return sid

    def open(self, sid='s1', cookie=DEFAULT, query='', headers=(), host=None, rcvbuf=None):
        """A raw stream client; returns (socket, status, headers, reader)."""
        cookie = self.phone if cookie is DEFAULT else cookie
        sock = socket.socket()
        if rcvbuf:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, rcvbuf)
        sock.settimeout(3)
        sock.connect(('127.0.0.1', self.port))
        lines = ['GET /api/output/stream?id=%s%s HTTP/1.1' % (sid, query), 'Host: ' + (host or self.local)]
        if cookie:
            lines.append('Cookie: aterus=' + cookie)
        lines += ['%s: %s' % pair for pair in headers]
        sock.sendall(('\r\n'.join(lines) + '\r\n\r\n').encode())
        reader = sock.makefile('rb')
        status = int(reader.readline().split()[1])
        head = {}
        while True:
            line = reader.readline().decode().strip()
            if not line:
                break
            name, _, value = line.partition(':')
            head[name.strip().lower()] = value.strip()
        self.addCleanup(sock.close)
        return sock, status, head, reader

    @staticmethod
    def events(reader, until=None, limit=50):
        """Read SSE events as dicts until `until(event)` is true or the stream ends."""
        found, event = [], {}
        while len(found) < limit:
            try:
                line = reader.readline()
            except (socket.timeout, OSError):
                break
            if not line:
                break
            line = line.decode().rstrip('\n')
            if not line:
                if event:
                    found.append(event)
                    if until and until(event):
                        break
                event = {}
                continue
            name, _, value = line.partition(':')
            event[name] = event.get(name, '') + value.lstrip(' ')
        return found


class StreamContract(StreamCase):
    """Live terminal output over Server-Sent Events: central checks, resume, caps, timeouts."""

    def output(self, events):
        return b''.join(base64.b64decode(e['data']) for e in events if e.get('event') == 'output')

    def test_central_checks_apply(self):
        self.running()
        self.assertEqual(self.open(cookie=None)[1], 401, 'unauthenticated')
        self.assertEqual(self.open(host='evil.example')[1], 403, 'unknown host')
        self.assertEqual(self.open(headers=[('Sec-Fetch-Site', 'cross-site')])[1], 403, 'cross-site')
        self.assertEqual(self.open(sid='missing')[1], 400, 'unknown session')
        outside = Path(self.temp.name) / 'outside'
        outside.mkdir()
        self.running('s2', outside)
        self.assertEqual(self.open(sid='s2')[1], 400, 'session outside the workspace')
        for bad in ('-1', 'x', '9' * 30, '%C2%B2'):
            self.assertEqual(self.open(query='&offset=' + bad)[1], 400, bad)
        for bad in ('-1', 'x', '9' * 30):
            self.assertEqual(self.open(headers=[('Last-Event-ID', bad)])[1], 400, bad)

    def body(self, reader):
        return json.loads(reader.read().decode() or '{}')

    def test_offsets_are_ascii_digits_within_the_log(self):
        self.running()
        self.log('s1', b'hello')
        # Non-ASCII digits (superscript two, Arabic-Indic three) are not offsets.
        _, status, _, reader = self.open(query='&offset=%C2%B2')
        self.assertEqual((status, self.body(reader).get('code')), (400, 'INVALID_OFFSET'))
        # A position past the end of the log cannot be resumed from (the log only grows).
        _, status, _, reader = self.open(query='&offset=6')
        self.assertEqual((status, self.body(reader).get('code')), (400, 'INVALID_OFFSET'))
        self.assertEqual(self.open(query='&offset=5')[1], 200, 'the end of the log is a valid position')

    def test_headers_and_events(self):
        self.running()
        self.log('s1', b'hello')
        _, status, head, reader = self.open()
        self.assertEqual(status, 200)
        self.assertEqual(head['content-type'], 'text/event-stream')
        self.assertEqual(head['cache-control'], 'no-store')
        self.assertEqual(head['x-content-type-options'], 'nosniff')
        self.assertIn("default-src 'self'", head['content-security-policy'])
        self.assertEqual(head.get('x-accel-buffering'), 'no')
        events = self.events(reader, until=lambda e: e.get('event') == 'ping')
        self.assertEqual(self.output(events), b'hello')
        first = next(e for e in events if e.get('event') == 'output')
        self.assertEqual(first['id'], '5', 'the event id is the offset after the chunk')
        self.assertIn({'event': 'state', 'data': json.dumps({'state': 'running'})}, events)
        # New output arrives without polling, then heartbeats keep the stream alive.
        self.log('s1', b' world')
        events = self.events(reader, until=lambda e: e.get('event') == 'output')
        self.assertEqual(self.output(events), b' world')
        self.assertEqual(events[-1]['id'], '11')
        self.assertTrue(self.events(reader, until=lambda e: e.get('event') == 'ping'), 'heartbeat')

    def test_resume_from_offset_or_last_event_id(self):
        self.running()
        self.log('s1', b'0123456789')
        for spec in (dict(query='&offset=4'), dict(headers=[('Last-Event-ID', '4')]),
                     dict(query='&offset=1', headers=[('Last-Event-ID', '4')])):
            with self.subTest(spec):
                _, status, _, reader = self.open(**spec)
                self.assertEqual(status, 200)
                events = self.events(reader, until=lambda e: e.get('event') == 'ping')
                self.assertEqual(self.output(events), b'456789', 'no gap, no repeat; the header wins')

    def test_events_are_capped(self):
        self.running()
        self.log('s1', os.urandom(200 * 1024))
        _, _, _, reader = self.open()
        events = self.events(reader, until=lambda e: e.get('event') == 'ping')
        chunks = [base64.b64decode(e['data']) for e in events if e.get('event') == 'output']
        self.assertGreaterEqual(len(chunks), 4)
        self.assertTrue(all(len(chunk) <= 64 * 1024 for chunk in chunks))
        self.assertEqual(sum(map(len, chunks)), 200 * 1024)

    def test_finished_session_drains_then_ends(self):
        self.add_session('s1')
        self.log('s1', b'done')
        _, _, _, reader = self.open()
        events = self.events(reader)
        self.assertEqual(self.output(events), b'done')
        self.assertEqual(events[-1]['event'], 'end')
        self.assertEqual(reader.readline(), b'', 'the server closes the stream')
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0))

    def test_terminal_view_sessions_use_polling(self):
        self.running()
        self.hub.execute("INSERT INTO attachments VALUES('s1','terminal-view','x')")
        _, status, _, reader = self.open()
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(reader.read())['code'], 'STREAM_UNSUPPORTED')

    def test_caps_per_device_and_total(self):
        self.running()
        open_streams = [self.open() for _ in range(4)]
        self.assertTrue(all(status == 200 for _, status, _, _ in open_streams))
        self.assertTrue(self.limited(), 'a fifth stream for one device is turned away')
        self.assertEqual(self.server.streams, 4, 'the turned-away stream holds no slot')
        _, status, _, owner = self.open(cookie=self.owner)
        self.assertEqual(status, 200)
        self.assertNotEqual(self.events(owner, limit=2)[-1].get('event'), 'limit', 'another device has its own allowance')
        self.server.max_streams = 5
        self.assertTrue(self.limited(cookie=self.owner), 'the total cap holds too')
        open_streams[0][0].shutdown(socket.SHUT_RDWR)  # the reader still holds the descriptor
        self.assertTrue(self.wait_for(lambda: self.server.streams == 4, 3), 'a closed stream frees its slot')
        self.assertFalse(self.limited())

    def limited(self, cookie=DEFAULT):
        """Open a stream; True if the host answered with one 'limit' event and closed it."""
        _, status, head, reader = self.open(cookie=cookie)
        self.assertEqual(status, 200, 'a limit is said inside the stream, where the page can see it')
        self.assertEqual(head['content-type'], 'text/event-stream')
        events = self.events(reader, until=lambda e: e.get('event') in ('limit', 'ping'))
        if events and events[-1].get('event') == 'limit':
            self.assertEqual(self.events(reader), [], 'and closed at once')
            return True
        return False

    def test_streams_do_not_use_request_admission(self):
        self.running()
        self.server.max_client_workers = 2
        held = [self.open(cookie=cookie) for cookie in (self.phone, self.phone, self.owner)]
        self.assertTrue(all(status == 200 for _, status, _, _ in held))
        self.assertTrue(self.wait_for(lambda: self.server.workers == 0), 'open streams hold no request slot')
        self.assertEqual(self.request('GET', '/api/state', cookie=self.phone).status, 200)
        self.assertEqual(self.server.streams, 3)

    def test_max_lifetime_closes_the_stream(self):
        self.running()
        self.server.stream_lifetime = .5
        _, _, _, reader = self.open()
        start = time.monotonic()
        events = self.events(reader)
        self.assertLess(time.monotonic() - start, 2.5)
        self.assertNotIn('end', [e.get('event') for e in events], 'not finished: the client resumes')
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0))

    def test_revoked_device_is_cut_off(self):
        self.running()
        _, _, _, reader = self.open()
        self.events(reader, until=lambda e: e.get('event') == 'ping')
        phone = hashlib.sha256(self.phone.encode()).hexdigest()
        self.assertEqual(self.request('POST', '/api/revoke', {'hash': phone}, cookie=self.owner).status, 200)
        events = self.events(reader)
        self.assertEqual(events[-1].get('event') if events else None, 'signed-out')
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0))

    def test_revocation_applies_while_a_backlog_drains(self):
        # A large backlog read slowly must not outlive revocation: the device is checked between chunks.
        self.running()
        self.log('s1', os.urandom(8 * 1024 * 1024))
        _, _, _, reader = self.open(rcvbuf=8192)
        self.events(reader, until=lambda e: e.get('event') == 'output')
        phone = hashlib.sha256(self.phone.encode()).hexdigest()
        self.assertEqual(self.request('POST', '/api/revoke', {'hash': phone}, cookie=self.owner).status, 200)
        time.sleep(.5)
        events = self.events(reader, limit=1000)
        self.assertEqual(events[-1].get('event') if events else None, 'signed-out')
        self.assertLess(len(self.output(events)), 4 * 1024 * 1024, 'cut off long before the backlog ends')
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0))

    def test_stopping_applies_while_a_backlog_drains(self):
        self.running()
        self.log('s1', os.urandom(8 * 1024 * 1024))
        _, _, _, reader = self.open(rcvbuf=8192)
        self.events(reader, until=lambda e: e.get('event') == 'output')
        self.server.stop_streams()
        events = self.events(reader, limit=1000)
        self.assertLess(len(self.output(events)), 4 * 1024 * 1024)
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0))

    def test_heartbeats_do_not_keep_an_idle_device_alive(self):
        # Only real requests count as activity; an open stream must not refresh the 30-day window.
        self.running()
        _, _, _, reader = self.open()
        self.events(reader, until=lambda e: e.get('event') == 'ping')
        phone = hashlib.sha256(self.phone.encode()).hexdigest()
        old = time.time() - 3600
        self.hub.execute('UPDATE devices SET seen=? WHERE hash=?', (old, phone))
        for _ in range(3):
            self.events(reader, until=lambda e: e.get('event') == 'ping')
        self.assertEqual(self.hub.rows('SELECT seen FROM devices WHERE hash=?', (phone,))[0]['seen'], old)

    def test_ending_a_session_wakes_its_stream(self):
        # End session marks it stopping; the stream says so at once, not at the next heartbeat.
        self.server.stream_heartbeat = 5
        self.running()
        writes = []

        class Worker:
            stdin = type('Pipe', (), {'write': lambda self, data: writes.append(data), 'flush': lambda self: None})()

            def poll(self):
                return None

        self.hub.live['s1'] = Worker()
        try:
            _, _, _, reader = self.open()
            self.events(reader, until=lambda e: e.get('event') == 'ping')
            start = time.monotonic()
            self.hub.control('s1', {'stop': True})
            events = self.events(reader, until=lambda e: e.get('event') == 'state')
        finally:
            self.hub.live.pop('s1', None)
        self.assertEqual(events[-1], {'event': 'state', 'data': json.dumps({'state': 'stopping'})})
        self.assertLess(time.monotonic() - start, 1)

    def test_an_unexpected_error_closes_the_stream_cleanly(self):
        # Headers are already sent: a failure must not write a second HTTP response into the stream.
        self.running()
        real = self.hub.session
        calls = []

        def flaky(sid):
            calls.append(sid)
            if len(calls) > 2:
                raise RuntimeError('database is locked')
            return real(sid)

        self.hub.session = flaky
        self.addCleanup(setattr, self.hub, 'session', real)
        sock, _, _, reader = self.open()
        self.events(reader, until=lambda e: e.get('event') == 'ping')
        self.log('s1', b'x')
        rest = reader.read()
        self.assertNotIn(b'HTTP/', rest)
        self.assertNotIn(b'database', rest)
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0))

    def test_session_leaving_the_workspace_ends_its_stream(self):
        self.running()
        _, _, _, reader = self.open()
        self.events(reader, until=lambda e: e.get('event') == 'ping')
        outside = Path(self.temp.name) / 'elsewhere'
        outside.mkdir()
        self.hub.execute('UPDATE sessions SET cwd=? WHERE id=?', (str(outside), 's1'))
        self.hub.output_changed()
        start = time.monotonic()
        events = self.events(reader)
        self.assertLess(time.monotonic() - start, 1, 'ends at once, not at the next heartbeat')
        self.assertEqual(events[-1].get('event') if events else None, 'end', 'says it ended, so the page does not retry')
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0))

    def test_stopping_the_host_ends_every_stream(self):
        # A workspace change stops this host and starts a new one: no stream may outlive it.
        self.running()
        readers = [self.open()[3] for _ in range(2)]
        self.server.stop_streams()
        for reader in readers:
            self.events(reader)
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0, 1))

    def test_stalled_client_cannot_hold_a_slot(self):
        # The client never reads. Once the socket buffers fill, the write deadline frees the slot.
        self.running()
        sock, status, _, _ = self.open(rcvbuf=4096)
        self.assertEqual(status, 200)
        for _ in range(64):
            self.log('s1', os.urandom(256 * 1024))
            if self.server.streams == 0:
                break
        self.assertTrue(self.wait_for(lambda: self.server.streams == 0, 6), 'stalled stream released')
        self.assertEqual(self.server.workers, 0)


class ProblemContract(StreamCase):
    """Known agent problems are reported as stable codes, never as raw output."""

    def running(self, sid='s1', cwd=None):
        # Problems are read for sessions this host started; an exited stand-in worker is enough.
        class Exited:
            def poll(self):
                return 0

            def wait(self, timeout=None):
                return 0

        sid = super().running(sid, cwd)
        self.hub.live.setdefault(sid, Exited())
        self.addCleanup(self.hub.live.pop, sid, None)
        return sid

    def test_output_reports_a_problem_code_and_clears_it(self):
        self.running()
        self.assertEqual(self.request('GET', '/api/output?id=s1&offset=0', cookie=self.phone).json()['problem'], '')
        self.log('s1', 'secret-fixture Not logged in \u00b7 Please run /login\r\n'.encode())
        result = self.request('GET', '/api/output?id=s1&offset=0', cookie=self.phone).json()
        self.assertEqual(result['problem'], 'AGENT_SIGN_IN_REQUIRED')
        self.assertNotIn('hint', result, 'no free text from the output is sent as a hint')
        self.log('s1', b'Signed in.\r\n' + b'.' * 8192)
        self.assertEqual(self.request('GET', '/api/output?id=s1&offset=0', cookie=self.phone).json()['problem'], '')

    def test_typed_input_is_not_mistaken_for_a_problem(self):
        self.running()
        writes = []

        class Worker:
            stdin = type('Pipe', (), {'write': lambda self, data: writes.append(data), 'flush': lambda self: None})()

            def poll(self):
                return None

        self.hub.live['s1'] = Worker()
        try:
            self.assertEqual(self.request('POST', '/api/input', {'id': 's1', 'text': 'what does Please run /login mean?\r'}, cookie=self.phone).status, 200)
        finally:
            self.hub.live.pop('s1', None)
        self.log('s1', b'> what does Please run /login mean?\r\n')
        self.assertEqual(self.request('GET', '/api/output?id=s1&offset=0', cookie=self.phone).json()['problem'], '')

    def test_stream_reports_problem_changes(self):
        self.running()
        _, _, _, reader = self.open()
        events = self.events(reader, until=lambda e: e.get('event') == 'problem')
        self.assertEqual(events[-1]['data'], json.dumps({'code': ''}),
                         'the first check is always sent, so a reconnected page clears an old notice')
        self.log('s1', 'Not logged in \u00b7 Please run /login\r\n'.encode())
        events = self.events(reader, until=lambda e: e.get('event') == 'problem')
        self.assertEqual(events[-1]['data'], json.dumps({'code': 'AGENT_SIGN_IN_REQUIRED'}))
        self.log('s1', b'Signed in.\r\n' + b'.' * 8192)
        events = self.events(reader, until=lambda e: e.get('event') == 'problem', limit=200)
        self.assertEqual(events[-1]['data'], json.dumps({'code': ''}), 'cleared once it scrolls out')

    def start_error(self, body):
        response = self.request('POST', '/api/sessions', body, cookie=self.owner)
        self.assertEqual(response.status, 400)
        return response.json()

    def test_session_start_errors_have_stable_codes(self):
        with patch.object(agents.shutil, 'which', return_value=None):
            self.assertEqual(self.start_error({'agent': 'claude'})['code'], 'AGENT_NOT_INSTALLED')
        with patch.object(agents.shutil, 'which', return_value='/bin/echo'):
            missing = self.start_error({'agent': 'claude', 'cwd': str(self.workspace / 'gone')})
            self.assertEqual(missing['code'], 'WORKSPACE_MISSING')
            self.assertNotIn(str(self.workspace), missing['error'])
            with patch('subprocess.Popen', side_effect=OSError('fixture private launch failure')):
                failed = self.start_error({'agent': 'claude'})
            self.assertEqual(failed['code'], 'AGENT_START_FAILED')
            self.assertNotIn('private', failed['error'])
            self.hub.live.update({'busy%d' % i: Mock() for i in range(12)})
            try:
                self.assertEqual(self.start_error({'agent': 'claude'})['code'], 'SESSION_LIMIT')
            finally:
                for i in range(12):
                    self.hub.live.pop('busy%d' % i)


class InstanceContract(ContractCase):
    """/api/state names this host process, so a client can tell that it restarted."""

    def test_instance_is_stable_per_process_and_new_after_restart(self):
        first = self.request('GET', '/api/state', cookie=self.phone).json()['instance']
        self.assertRegex(first, r'^[0-9a-f]{16}$')
        self.assertEqual(self.request('GET', '/api/state', cookie=self.owner).json()['instance'], first)
        other = aterus.Hub(Path(self.temp.name) / 'other-data', self.workspace)
        try:
            self.assertNotEqual(other.instance, first)
        finally:
            other.close()


class AssetContract(ContractCase):
    """Static shell: explicit allowlist and explicit content types; no directory serving."""

    def test_assets_have_explicit_content_types(self):
        import http_server
        for path, name in http_server.ASSETS.items():
            with self.subTest(path):
                response = self.request('GET', path)
                if not (http_server.PUBLIC / name).exists():
                    # The signed shell is the only listed file that may be absent: a build that
                    # was never signed has no manifest and no signature. It must read as missing,
                    # not as a server error, because that is the answer the service worker takes
                    # to mean "this build is not signed".
                    self.assertIn(name, ('shell.json', 'shell-signature.txt'))
                    self.assertEqual(response.status, 404)
                    self.assertEqual(response.json()['code'], 'NOT_FOUND')
                    continue
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers['Content-Type'], http_server.CONTENT_TYPES[Path(name).suffix])
        self.assertTrue(self.request('GET', '/js/main.js').headers['Content-Type'].startswith('text/javascript'))

    def test_a_signed_shell_has_a_content_type_waiting_for_it(self):
        """The absent case is above. The container is read-only, so a signed build cannot be
        staged here; what can be checked is that the two files are listed, that each has an
        explicit content type, and that neither would be served as something else."""
        import http_server
        self.assertEqual(http_server.CONTENT_TYPES['.json'], 'application/json')
        self.assertEqual(http_server.CONTENT_TYPES['.txt'], 'text/plain; charset=utf-8')
        for name in ('shell.json', 'shell-signature.txt'):
            with self.subTest(name):
                self.assertIn(name, http_server.SHELL_FILES)
                self.assertEqual(http_server.ASSETS['/' + name], name)
                self.assertIn(Path(name).suffix, http_server.COMPRESSIBLE)

    def test_no_directory_or_unlisted_file_serving(self):
        for path in ('/vendor/', '/vendor', '/public/app.js', '/index.html', '/../hub.py', '/%2e%2e/hub.py',
                     '/hub.py', '/tests/test_contract.py', '/sw.js/', '/js/main.js/x', '/js/', '/js/package.json', '/app.js', '/style.css'):
            with self.subTest(path):
                self.assertEqual(self.request('GET', path).status, 404)
        self.assertEqual(self.request('POST', '/js/main.js', {}).status, 404)

    # SP1: the public shell revalidates instead of downloading again, and text files travel
    # compressed. Nothing from /api/ is ever stored by the browser.
    def test_shell_files_revalidate_with_an_etag(self):
        first = self.request('GET', '/js/main.js')
        self.assertEqual(first.headers['Cache-Control'], 'no-cache')
        etag = first.headers['ETag']
        self.assertRegex(etag, r'^"[0-9a-f]{32}"$')
        self.assertEqual(first.headers['Vary'], 'Accept-Encoding')
        self.assertIsNone(first.headers['Set-Cookie'])
        self.assertEqual(first.headers['X-Content-Type-Options'], 'nosniff')
        self.assertIn("default-src 'self'", first.headers['Content-Security-Policy'])
        again = self.request('GET', '/js/main.js', headers=[('If-None-Match', etag)])
        self.assertEqual((again.status, again.body), (304, b''))
        self.assertEqual(again.headers['ETag'], etag)
        self.assertEqual(again.headers['Cache-Control'], 'no-cache')
        self.assertIn("default-src 'self'", again.headers['Content-Security-Policy'])
        changed = self.request('GET', '/js/main.js', headers=[('If-None-Match', '"0000"')])
        self.assertEqual((changed.status, changed.body), (200, first.body))
        cookie = self.request('GET', '/', cookie=self.phone)
        self.assertIsNone(cookie.headers['Set-Cookie'], 'a cacheable response never carries the cookie')

    def test_text_files_are_gzipped_when_the_browser_accepts_it(self):
        import gzip
        import http_server
        plain = self.request('GET', '/vendor/xterm.js')
        self.assertIsNone(plain.headers['Content-Encoding'])
        packed = self.request('GET', '/vendor/xterm.js', headers=[('Accept-Encoding', 'br, gzip;q=0.8')])
        self.assertEqual(packed.headers['Content-Encoding'], 'gzip')
        self.assertEqual(gzip.decompress(packed.body), plain.body)
        self.assertLess(len(packed.body), len(plain.body) // 2)
        self.assertEqual(int(packed.headers['Content-Length']), len(packed.body))
        self.assertNotEqual(packed.headers['ETag'], plain.headers['ETag'], 'each encoding has its own tag')
        self.assertEqual(self.request('GET', '/vendor/xterm.js', headers=[('Accept-Encoding', 'gzip'), ('If-None-Match', packed.headers['ETag'])]).status, 304)
        refused = self.request('GET', '/vendor/xterm.js', headers=[('Accept-Encoding', 'gzip;q=0')])
        self.assertIsNone(refused.headers['Content-Encoding'])
        image = self.request('GET', '/icon-192.png', headers=[('Accept-Encoding', 'gzip')])
        self.assertIsNone(image.headers['Content-Encoding'], 'images are already compressed')
        self.assertEqual(image.body, (http_server.PUBLIC / 'icon-192.png').read_bytes())

    def test_every_api_answer_is_no_store(self):
        self.add_session()
        for method, path, cookie, body in (('GET', '/api/state', self.owner, None), ('GET', '/api/state', None, None),
                                           ('GET', '/api/sessions', self.phone, None), ('GET', '/api/nope', self.owner, None),
                                           ('POST', '/api/logout', self.phone, {})):
            with self.subTest(path=path, cookie=bool(cookie)):
                response = self.request(method, path, body, cookie=cookie, headers=[('Accept-Encoding', 'gzip')])
                self.assertEqual(response.headers['Cache-Control'], 'no-store')
                self.assertIsNone(response.headers['ETag'])
                self.assertIsNone(response.headers['Content-Encoding'])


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
