"""Push to iPhone: RFC 8291 encryption, RFC 8292 VAPID, the endpoint allowlist, a local fake
push service, the key file, and the hub's sending rules. Needs cryptography (installed in the
isolated test image from host/requirements-push.txt)."""
import base64
import http.client
import http.server
import json
import os
import stat
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import aterus  # noqa: E402
import push  # noqa: E402


def b64(text):
    text = ''.join(text.split())
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


# RFC 8291 Appendix A (whitespace in the RFC's values removed).
RFC = {
    'plaintext': 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
    'as_public': 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    'as_private': 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    'ua_public': 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    'ua_private': 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
    'salt': 'DGv6ra1nlYgDCS1FRnbzlw',
    'auth': 'BTBZMqHH6r4Tts7J_aSIgg',
    'header': 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    'ciphertext': '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
}


def private_from(raw):
    from cryptography.hazmat.primitives.asymmetric import ec
    return ec.derive_private_key(int.from_bytes(raw, 'big'), ec.SECP256R1())


def subscriber():
    """A user agent's key pair and auth secret, as a browser would make them."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    key = ec.generate_private_key(ec.SECP256R1())
    public = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return key, push.b64e(public), push.b64e(os.urandom(16))


def decrypt(body, ua_key, auth_b64):
    """The user agent's side of RFC 8291, to check what the host sends."""
    import hashlib
    import hmac
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    salt, size, idlen = body[:16], int.from_bytes(body[16:20], 'big'), body[20]
    as_public = body[21:21 + idlen]
    ciphertext = body[21 + idlen:]
    assert size == 4096 and idlen == 65
    shared = ua_key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_public))
    ua_public = ua_key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)

    def hkdf(salt, ikm, info, length):
        prk = hmac.new(salt, ikm, hashlib.sha256).digest()
        return hmac.new(prk, info + b'\x01', hashlib.sha256).digest()[:length]
    ikm = hkdf(b64(auth_b64), shared, b'WebPush: info\x00' + ua_public + as_public, 32)
    cek = hkdf(salt, ikm, b'Content-Encoding: aes128gcm\x00', 16)
    nonce = hkdf(salt, ikm, b'Content-Encoding: nonce\x00', 12)
    padded = AESGCM(cek).decrypt(nonce, ciphertext, None)
    assert padded.rstrip(b'\x00').endswith(b'\x02')
    return padded.rstrip(b'\x00')[:-1]


@unittest.skipUnless(push.available(), 'cryptography is not installed')
class EncryptionTests(unittest.TestCase):
    def test_rfc8291_appendix_a(self):
        body = push.encrypt(b64(RFC['plaintext']), RFC['ua_public'], RFC['auth'],
                            salt=b64(RFC['salt']), server_key=private_from(b64(RFC['as_private'])))
        self.assertEqual(body, b64(RFC['header']) + b64(RFC['ciphertext']))

    def test_the_subscriber_can_read_it(self):
        key, public, auth = subscriber()
        message = json.dumps({'title': 'Aterus', 'body': 'A session needs you.'}).encode()
        body = push.encrypt(message, public, auth)
        self.assertEqual(decrypt(body, key, auth), message)
        self.assertNotIn(b'session needs you', body)
        self.assertNotEqual(body[:16], push.encrypt(message, public, auth)[:16], 'a fresh salt every time')

    def test_payload_has_a_size_limit(self):
        _, public, auth = subscriber()
        with self.assertRaises(ValueError):
            push.encrypt(b'x' * (push.MAX_PAYLOAD + 1), public, auth)

    def test_subscriber_keys_are_checked(self):
        _, public, auth = subscriber()
        self.assertEqual(len(push.check_keys(public, auth)[0]), 65)
        bad = [
            (public[:-2], auth),                      # short point
            (push.b64e(b'\x03' + b64(public)[1:]), auth),  # not an uncompressed point
            (push.b64e(b'\x04' + bytes(64)), auth),   # off the curve
            (public, auth[:-2]),                      # short auth secret
            (public + '=', auth),                     # padding is not base64url without padding
            (public, 'not base64!!!!!!!!!!!!'),
            (12, auth),
        ]
        for p256dh, secret in bad:
            with self.subTest(p256dh=str(p256dh)[:12], auth=str(secret)[:12]):
                with self.assertRaises(ValueError):
                    push.check_keys(p256dh, secret)


@unittest.skipUnless(push.available(), 'cryptography is not installed')
class VapidTests(unittest.TestCase):
    def test_signed_header_verifies_with_the_public_key(self):
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
        key = private_from(b64(RFC['as_private']))
        header = push.vapid_header(key, 'https://web.push.apple.com/QGuQyavXutnMH6', 'https://phone.example', now=1000)
        self.assertTrue(header.startswith('vapid t='))
        token, public = header[len('vapid t='):].split(', k=')
        self.assertEqual(public, RFC['as_public'])
        head, claims, signature = token.split('.')
        self.assertEqual(json.loads(b64(head)), {'typ': 'JWT', 'alg': 'ES256'})
        self.assertEqual(json.loads(b64(claims)), {'aud': 'https://web.push.apple.com', 'exp': 1000 + 12 * 3600, 'sub': 'https://phone.example'})
        raw = b64(signature)
        self.assertEqual(len(raw), 64, 'ES256 signatures are r||s, not DER')
        der = encode_dss_signature(int.from_bytes(raw[:32], 'big'), int.from_bytes(raw[32:], 'big'))
        key.public_key().verify(der, (head + '.' + claims).encode(), ec.ECDSA(hashes.SHA256()))

    def test_subject_is_left_out_without_an_https_origin(self):
        key = private_from(b64(RFC['as_private']))
        token = push.vapid_header(key, 'https://fcm.googleapis.com/fcm/send/x', None, now=0)[len('vapid t='):].split(', k=')[0]
        self.assertNotIn('sub', json.loads(b64(token.split('.')[1])))


class EndpointTests(unittest.TestCase):
    def test_only_known_push_services(self):
        good = ['https://web.push.apple.com/QGuQyavXutnMH6', 'https://api.push.apple.com/x',
                'https://fcm.googleapis.com/fcm/send/abc:def', 'https://updates.push.services.mozilla.com/wpush/v2/x',
                'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB']
        for url in good:
            with self.subTest(url=url):
                self.assertEqual(push.check_endpoint(url)[0], url.split('/')[2])
        bad = ['http://web.push.apple.com/x', 'https://evil.example/x', 'https://push.apple.com.evil.example/x',
               'https://evilpush.apple.com/x', 'https://web.push.apple.com:8443/x', 'https://user@web.push.apple.com/x',
               'https://127.0.0.1/x', 'https://[::1]/x', 'https://fcm.googleapis.com', 'https://fcm.googleapis.com/x#y',
               'https://fcm.googleapis.com/' + 'a' * push.MAX_ENDPOINT, 'https://fcm.googleapis.com/a b',
               'https://fcm.googleapis.com/a\r\nX: y', 'https://FCM.googleapis.com./x', None, 7]
        for url in bad:
            with self.subTest(url=str(url)[:60]):
                with self.assertRaises(ValueError):
                    push.check_endpoint(url)

    def test_only_public_addresses(self):
        def resolver(*addresses):
            return lambda host, port, *rest: [(2 if ':' not in a else 10, 1, 6, '', (a, port)) for a in addresses]
        for addresses in (('127.0.0.1',), ('10.0.0.8',), ('192.168.1.2',), ('169.254.169.254',), ('::1',),
                          ('fd00::1',), ('17.0.0.1', '10.0.0.1'), ('100.64.0.1',), ('0.0.0.0',), ('::ffff:10.0.0.1',),
                          ('::ffff:127.0.0.1',)):
            with self.subTest(addresses=addresses):
                with self.assertRaises(push.PushRefused):
                    push.send('https://web.push.apple.com/x', b'body', {}, resolve=resolver(*addresses),
                              opener=lambda *a: self.fail('never connects'))
        self.assertEqual(push.public_addresses('web.push.apple.com', resolver('17.253.0.1')), ['17.253.0.1'])


class FakePushService(http.server.BaseHTTPRequestHandler):
    """Records what the host sends and answers as told."""
    answer = (201, b'', {})
    seen = []

    def do_POST(self):
        length = int(self.headers.get('Content-Length', 0))
        FakePushService.seen.append((self.path, dict(self.headers), self.rfile.read(length)))
        status, body, headers = FakePushService.answer
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class FakeServiceTests(unittest.TestCase):
    def setUp(self):
        FakePushService.seen = []
        FakePushService.answer = (201, b'', {})
        self.server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), FakePushService)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.connections = []

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def opener(self, host, address, timeout):
        # The real opener pins TLS to the checked address; this one talks plain HTTP to the fake.
        self.connections.append((host, address, timeout))
        return http.client.HTTPConnection('127.0.0.1', self.server.server_address[1], timeout=timeout)

    def send(self, **headers):
        resolve = lambda host, port, *rest: [(2, 1, 6, '', ('17.253.0.1', port))]
        return push.send('https://web.push.apple.com/QGuQ?x=1', b'\x00body', headers, resolve=resolve, opener=self.opener)

    def test_request_shape(self):
        self.assertEqual(self.send(TTL='3600', Urgency='high', Topic='abc'), 201)
        path, headers, body = FakePushService.seen[0]
        self.assertEqual((path, body), ('/QGuQ?x=1', b'\x00body'))
        self.assertEqual(headers['Content-Encoding'], 'aes128gcm')
        self.assertEqual(headers['Content-Type'], 'application/octet-stream')
        self.assertEqual((headers['TTL'], headers['Urgency'], headers['Topic']), ('3600', 'high', 'abc'))
        self.assertEqual(self.connections, [('web.push.apple.com', '17.253.0.1', push.TIMEOUT)])
        self.assertNotIn('Cookie', headers)

    def test_redirects_are_not_followed(self):
        FakePushService.answer = (307, b'', {'Location': 'http://127.0.0.1:1/steal'})
        self.assertEqual(self.send(), 307)
        self.assertEqual(len(FakePushService.seen), 1)

    def test_large_answers_are_not_read_whole(self):
        FakePushService.answer = (400, b'x' * (push.RESPONSE_CAP * 50), {})
        self.assertEqual(self.send(), 400)

    def test_a_slow_answer_stops_at_the_deadline(self):
        class Dribble(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers.get('Content-Length', 0)))
                self.send_response(400)
                self.send_header('Content-Length', '100')
                self.end_headers()
                for _ in range(100):
                    try:
                        self.wfile.write(b'x')
                        self.wfile.flush()
                    except OSError:
                        return
                    time.sleep(0.2)

            def log_message(self, *args):
                pass
        slow = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Dribble)
        threading.Thread(target=slow.serve_forever, daemon=True).start()
        try:
            opener = lambda host, address, timeout: http.client.HTTPConnection('127.0.0.1', slow.server_address[1], timeout=timeout)
            resolve = lambda host, port, *rest: [(2, 1, 6, '', ('17.253.0.1', port))]
            started = time.monotonic()
            status = push.send('https://web.push.apple.com/x', b'b', {}, resolve=resolve, opener=opener, deadline=1)
            self.assertEqual(status, 400)
            self.assertLess(time.monotonic() - started, 3, 'one byte at a time does not hold the sender')
        finally:
            slow.shutdown()
            slow.server_close()

    def test_gone_subscriptions_are_reported(self):
        for status in (404, 410):
            FakePushService.answer = (status, b'', {})
            with self.subTest(status=status):
                self.assertEqual(self.send(), status)


@unittest.skipUnless(push.available(), 'cryptography is not installed')
class KeyFileTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_created_private_and_reused(self):
        path = self.root / 'vapid.pem'
        first = push.load_key(path)
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(push.public_key(push.load_key(path)), push.public_key(first))
        self.assertEqual(len(b64(push.public_key(first))), 65)

    def test_a_linked_key_file_is_never_followed(self):
        target = self.root / 'elsewhere.pem'
        push.load_key(target)
        link = self.root / 'vapid.pem'
        link.symlink_to(target)
        with self.assertRaises(OSError):
            push.load_key(link)

    def test_a_key_others_can_read_or_a_broken_key_is_refused(self):
        path = self.root / 'vapid.pem'
        push.load_key(path)
        path.chmod(0o640)
        with self.assertRaises(OSError):
            push.load_key(path)
        broken = self.root / 'broken.pem'
        broken.write_bytes(b'-----BEGIN PRIVATE KEY-----\nnot a key\n')
        broken.chmod(0o600)
        with self.assertRaises(OSError):
            push.load_key(broken)
        self.assertEqual(sorted(item.name for item in self.root.iterdir()), ['broken.pem', 'vapid.pem'], 'no temporary files left')

    def test_topic_is_short_and_not_the_session_id(self):
        topic = push.topic(b'k' * 32, 'session-1')
        self.assertLessEqual(len(topic), 32)
        self.assertRegex(topic, r'^[A-Za-z0-9_-]+$')
        self.assertNotIn('session', topic)
        self.assertEqual(topic, push.topic(b'k' * 32, 'session-1'))
        self.assertNotEqual(topic, push.topic(b'k' * 32, 'session-2'))


@unittest.skipUnless(push.available(), 'cryptography is not installed')
class HubPushTests(unittest.TestCase):
    """Sending rules, with a recording sender in place of the network."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        (root / 'workspace').mkdir()
        self.hub = aterus.Hub(root / 'data', root / 'workspace')
        self.hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                         ('s1', 'codex', 'Fix login', str(root / 'workspace'), time.time(), 'running', None, '', ''))
        self.hub.live['s1'] = object()
        self.hub.signal_sessions['s1'] = {'agent': 'codex', 'events': None, 'offset': 0, 'carry': b'', 'files': []}
        self.sent = []
        self.status = 201
        self.hub.push_sender = self.record
        self.hub.push_async = False  # send in the calling thread, so tests see the result at once
        self.timers = []
        self.hub.push_timer = lambda seconds, callback: self.timers.append((seconds, callback))
        self.phone = self.hub.issue_device('Phone')
        self.device = self.hub.device(self.phone)['hash']
        self.ua_key, public, auth = subscriber()
        self.auth = auth
        self.hub.push_subscribe(self.device, 'https://web.push.apple.com/abc', public, auth, 'https://phone.example')

    def tearDown(self):
        self.hub.live.pop('s1', None)
        self.hub.close()
        self.temp.cleanup()

    def record(self, endpoint, body, headers):
        self.sent.append((endpoint, body, headers))
        return self.status

    def message(self, index=-1):
        return json.loads(decrypt(self.sent[index][1], self.ua_key, self.auth))

    def ask(self, text=b'Approval requested: ls'):
        self.hub.signal_output('s1', b'\x1b]9;' + text + b'\x07')

    def answer(self):
        self.hub.remember_input('s1', 'y')

    def test_a_hook_question_is_sent_without_a_page_open(self):
        # Claude Code writes a word to its hook file; the next output makes the hub read it.
        folder = self.hub.data / 'signals'
        folder.mkdir(mode=0o700, exist_ok=True)
        events = folder / 's1.events'
        events.write_bytes(b'')
        self.hub.signal_sessions['s1'] = {'agent': 'claude', 'events': str(events), 'offset': 0, 'carry': b'', 'files': []}
        events.write_bytes(b'permission\n')
        self.hub.signal_output('s1', b'Allow this edit?')
        self.assertEqual(len(self.sent), 1)

    def test_status_names_the_key_and_the_subscription(self):
        state = self.hub.push_status(self.device)
        self.assertTrue(state['available'] and state['subscribed'])
        self.assertEqual(len(b64(state['key'])), 65)
        self.assertEqual(state['show_text'], False, 'details stay off the lock screen by default')
        self.assertFalse(self.hub.push_status('0' * 64)['subscribed'])
        key = self.hub.data / 'vapid.pem'
        self.assertEqual(stat.S_IMODE(key.stat().st_mode), 0o600)

    def test_one_alert_per_question_with_generic_text(self):
        self.ask()
        self.ask()
        self.assertEqual(len(self.sent), 1, 'a repeated signal is the same question')
        endpoint, _, headers = self.sent[0]
        self.assertEqual(endpoint, 'https://web.push.apple.com/abc')
        self.assertEqual((headers['Urgency'], headers['TTL']), ('high', '3600'))
        self.assertEqual(headers['Topic'], push.topic(self.hub.push_topic_key, 's1'))
        self.assertTrue(headers['Authorization'].startswith('vapid t='))
        message = self.message()
        self.assertEqual((message['title'], message['body']), ('Aterus', 'A session needs you.'))
        self.assertEqual(message['session'], 's1')
        self.assertNotIn('ls', json.dumps(message), 'never the question text')
        self.assertNotIn('Fix login', json.dumps(message))

    def test_details_only_when_turned_on(self):
        self.hub.push_settings(self.device, True, None, None, 0)
        self.ask()
        message = self.message()
        self.assertEqual(message['title'], 'Codex needs you')
        self.assertIn('Fix login', message['body'])
        self.assertNotIn('Approval requested', json.dumps(message), 'the question itself is never sent')

    def test_at_most_one_alert_per_session_every_two_minutes(self):
        clock = [1000.0]
        with patch('hub.time.time', lambda: clock[0]):
            self.ask()
            self.answer()
            self.ask()
            self.assertEqual(len(self.sent), 1, 'a second question within two minutes stays in the app')
            self.answer()
            clock[0] += 121
            self.ask()
        self.assertEqual(len(self.sent), 2)

    def test_a_question_inside_the_gap_is_alerted_when_it_ends(self):
        clock = [1000.0]
        with patch('hub.time.time', lambda: clock[0]):
            self.ask()
            self.answer()
            clock[0] += 30
            self.ask()
            self.assertEqual(len(self.sent), 1)
            (seconds, callback), = self.timers
            self.assertAlmostEqual(seconds, 90)
            clock[0] += 90
            callback()
            self.assertEqual(len(self.sent), 2, 'still open when the gap ends: alerted then')
            self.answer()
            clock[0] += 30
            self.ask()
            self.answer()
            clock[0] += 90
            self.timers[-1][1]()
        self.assertEqual(len(self.sent), 2, 'answered before the gap ended: no alert')

    def test_subscribing_needs_a_paired_device(self):
        _, public, auth = subscriber()
        with self.assertRaises(ValueError):
            self.hub.push_subscribe('0' * 64, 'https://web.push.apple.com/x', public, auth, 'https://phone.example')

    def test_at_most_twenty_alerts_per_device_per_hour(self):
        clock = [1000.0]
        with patch('hub.time.time', lambda: clock[0]):
            for _ in range(25):
                self.ask()
                self.answer()
                clock[0] += 121
        # 25 questions over 50 minutes: only 20 reach the phone.
        self.assertEqual(len(self.sent), 20)

    def test_quiet_hours(self):
        # 22:00 to 07:00 on the phone, which is 330 minutes ahead of UTC (getTimezoneOffset -330).
        self.hub.push_settings(self.device, False, 22 * 60, 7 * 60, -330)
        night = 1765400000 - (1765400000 % 86400) + (23 * 60 - 330) * 60  # 23:00 on the phone
        day = night + 12 * 3600                                           # 11:00 on the phone
        with patch('hub.time.time', lambda: night):
            self.ask()
        self.assertEqual(self.sent, [])
        self.answer()
        with patch('hub.time.time', lambda: day):
            self.ask()
        self.assertEqual(len(self.sent), 1)

    def test_settings_are_checked(self):
        for args in ((True, 1440, 0, 0), (True, -1, 0, 0), (True, 60, None, 0), (True, 60, 60, 0),
                     ('yes', None, None, 0), (True, None, None, 2000), (True, 1.5, 3, 0)):
            with self.subTest(args=args):
                with self.assertRaises(ValueError):
                    self.hub.push_settings(self.device, *args)

    def test_gone_subscriptions_are_deleted(self):
        self.status = 410
        self.ask()
        self.assertFalse(self.hub.push_status(self.device)['subscribed'])

    def test_removed_with_the_device(self):
        self.hub.forget_device(self.device)
        self.assertEqual(self.hub.rows('SELECT * FROM push_subscriptions'), [])

    def test_expired_devices_get_nothing(self):
        self.hub.execute('UPDATE devices SET seen=0 WHERE hash=?', (self.device,))
        self.ask()
        self.assertEqual(self.sent, [])
        self.assertEqual(self.hub.rows('SELECT * FROM push_subscriptions'), [], 'and lose the subscription')

    def test_only_to_origins_this_host_serves_now(self):
        self.hub.current_origins = lambda: {'https://other.example'}
        self.ask()
        self.assertEqual(self.sent, [], 'a tap would open an address that no longer works')

    def test_one_subscription_per_device_and_per_endpoint(self):
        _, public, auth = subscriber()
        self.hub.push_subscribe(self.device, 'https://web.push.apple.com/new', public, auth, 'https://phone.example')
        other = self.hub.device(self.hub.issue_device('Tablet'))['hash']
        self.hub.push_subscribe(other, 'https://web.push.apple.com/new', public, auth, 'https://phone.example')
        rows = self.hub.rows('SELECT device, endpoint FROM push_subscriptions')
        self.assertEqual(rows, [{'device': other, 'endpoint': 'https://web.push.apple.com/new'}])

    def test_test_alerts_are_limited(self):
        for _ in range(3):
            self.assertTrue(self.hub.push_test(self.device))
        self.assertFalse(self.hub.push_test(self.device))
        self.assertEqual(len(self.sent), 3)
        self.assertEqual(self.message()['kind'], 'test')

    def test_unavailable_without_cryptography(self):
        with patch('push.available', return_value=False):
            state = self.hub.push_status(self.device)
            self.assertEqual((state['available'], state['key']), (False, None))
            self.ask()
        self.assertEqual(self.sent, [])

    def test_a_slow_service_never_holds_the_lock(self):
        self.hub.push_async = True
        started, release = threading.Event(), threading.Event()

        def slow(*args):
            started.set()
            release.wait(5)
            return 201
        self.hub.push_sender = slow
        self.ask()
        self.assertTrue(started.wait(5))
        acquired = self.hub.lock.acquire(timeout=1)
        self.assertTrue(acquired, 'requests go on while a push is in flight')
        self.hub.lock.release()
        release.set()


if __name__ == '__main__':
    unittest.main()
