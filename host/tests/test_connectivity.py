"""No-network connector lifecycle fixtures; never creates a public URL."""
import hashlib
import hmac
import importlib.util
import io
import json
import os
from pathlib import Path
import queue
import socket
import ssl
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('connectivity', ROOT / 'connectivity.py')
connectivity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(connectivity)
ORIGIN = 'https://fixture-only-address.trycloudflare.com'


class LogPipe:
    def __init__(self):
        self.blocks = queue.Queue()
        self.closed = False

    def read(self, size):
        return self.blocks.get()

    def write_log(self, text):
        self.blocks.put(text.encode())

    def close(self):
        self.closed = True


class Connector:
    def __init__(self, ignore_terminate=False):
        self.stdout = LogPipe()
        self.code = None
        self.done = threading.Event()
        self.ignore_terminate = ignore_terminate
        self.terminations = 0
        self.kills = 0

    def poll(self):
        return self.code

    def finish(self, code=0):
        self.code = code
        self.done.set()
        self.stdout.blocks.put(b'')

    def wait(self, timeout=None):
        if not self.done.wait(timeout):
            raise subprocess.TimeoutExpired('fixture-cloudflared', timeout)
        return self.code

    def terminate(self):
        self.terminations += 1
        if not self.ignore_terminate:
            self.finish(-15)

    def kill(self):
        self.kills += 1
        self.finish(-9)


class ConnectorExecutableTests(unittest.TestCase):
    def test_path_takes_priority_over_bundle(self):
        with patch.object(connectivity.shutil, 'which', return_value='/installed/cloudflared'):
            self.assertEqual(connectivity.connector_executable(), '/installed/cloudflared')

    def test_bundle_requires_executable_and_missing_path_fails_clearly(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(connectivity, 'CONNECTOR_ROOT', Path(directory)), patch.object(connectivity.shutil, 'which', return_value=None):
            binary = Path(directory) / 'vendor' / 'bin' / ('cloudflared.exe' if os.name == 'nt' else 'cloudflared')
            binary.parent.mkdir(parents=True)
            self.assertIsNone(connectivity.connector_executable())
            if os.name == 'nt':
                binary.write_bytes(b'fixture only')
                binary.chmod(0o700)
            else:
                binary.symlink_to(sys.executable)
            self.assertEqual(connectivity.connector_executable(), str(binary))
            if os.name != 'nt':
                binary.unlink()
                binary.write_bytes(b'fixture only')
                binary.chmod(0o600)
                self.assertIsNone(connectivity.connector_executable())

    def test_windows_uses_exe_bundle_and_ignores_shell_wrapper(self):
        windows_os = SimpleNamespace(name='nt', access=os.access, X_OK=os.X_OK)
        with tempfile.TemporaryDirectory() as directory, patch.object(connectivity, 'CONNECTOR_ROOT', Path(directory)), patch.object(connectivity.shutil, 'which', return_value='C:\\bin\\cloudflared.cmd'), patch.object(connectivity, 'os', windows_os):
            binary = Path(directory) / 'vendor' / 'bin' / 'cloudflared.exe'
            binary.parent.mkdir(parents=True)
            if os.name == 'nt':
                binary.write_bytes(b'fixture only')
                binary.chmod(0o700)
            else:
                binary.symlink_to(sys.executable)
            self.assertEqual(connectivity.connector_executable(), str(binary))


class Reply:
    """The shape http.client hands back: a status and a body that is read once."""

    def __init__(self, status, body):
        self.status = status
        self._body = body.encode() if isinstance(body, str) else body

    def read(self, size=None):
        return self._body[:size] if size else self._body


class PublicResolverTests(unittest.TestCase):
    """The DNS question Aterus asks a public resolver, and what it will believe of the answer.

    No network: a UDP socket on loopback stands in for the resolver, so these are real packets
    going out and coming back, read by the real parser.
    """

    NAME = 'fixture-only-address.trycloudflare.com'

    def setUp(self):
        self.resolver = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.resolver.bind(('127.0.0.1', 0))
        self.resolver.settimeout(2)
        self.addCleanup(self.resolver.close)
        self.port = self.resolver.getsockname()[1]
        self.received = []

    def serve(self, build):
        """Answer one question with whatever `build(query)` returns; None sends nothing."""
        def run():
            try:
                query, source = self.resolver.recvfrom(4096)
            except OSError:
                return
            self.received.append(query)
            reply = build(query)
            if reply is not None:
                self.resolver.sendto(reply, source)
        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)

    def ask(self, timeout=.6):
        with patch.object(connectivity, 'DNS_PORT', self.port):
            return connectivity.public_addresses(self.NAME, servers=('127.0.0.1',), timeout=timeout)

    @staticmethod
    def record(address='203.0.113.7', kind=1, data=None):
        """One answer record for the name asked, written as a compression pointer to it."""
        body = data if data is not None else bytes(int(part) for part in address.split('.'))
        return (b'\xc0\x0c' + kind.to_bytes(2, 'big') + b'\x00\x01' + b'\x00\x00\x00\x1e'
                + len(body).to_bytes(2, 'big') + body)

    def answer(self, query, *, rcode=0, records=(), ident=None, question=None, count=None):
        head = (ident if ident is not None else query[:2]) + bytes([0x81, 0x80 | rcode])
        shown = len(records) if count is None else count
        return (head + (1).to_bytes(2, 'big') + shown.to_bytes(2, 'big') + b'\x00\x00\x00\x00'
                + (question if question is not None else query[12:]) + b''.join(records))

    def test_the_question_is_one_a_record_for_the_name_asked(self):
        self.serve(lambda query: self.answer(query, records=[self.record()]))
        self.assertEqual(self.ask(), ['203.0.113.7'])
        query = self.received[0]
        self.assertEqual(int.from_bytes(query[4:6], 'big'), 1, 'one question')
        self.assertEqual(query[6:12], b'\x00\x00\x00\x00\x00\x00', 'and nothing else in the packet')
        self.assertEqual(query[12:], connectivity.dns_question(self.NAME))
        self.assertIn(b'\x14fixture-only-address', query, 'the name is sent as labels')

    def test_every_address_in_the_answer_is_read(self):
        self.serve(lambda query: self.answer(query, records=[self.record('203.0.113.7'),
                                                             self.record('203.0.113.8')]))
        self.assertEqual(self.ask(), ['203.0.113.7', '203.0.113.8'])

    def test_a_name_reached_through_a_cname_still_gives_its_address(self):
        cname = self.record(kind=5, data=connectivity.dns_question('elsewhere.example')[:-4])
        self.serve(lambda query: self.answer(query, records=[cname, self.record('203.0.113.9')]))
        self.assertEqual(self.ask(), ['203.0.113.9'])

    def test_a_name_the_resolver_says_does_not_exist_has_no_address(self):
        self.serve(lambda query: self.answer(query, rcode=3))
        self.assertEqual(self.ask(), [])

    def test_a_name_with_no_address_record_has_no_address(self):
        self.serve(lambda query: self.answer(query))
        self.assertEqual(self.ask(), [])

    def test_no_answer_at_all_is_not_a_refusal(self):
        """None, not empty: a network that drops DNS is the one case for the local resolver."""
        self.serve(lambda query: None)
        self.assertIsNone(self.ask())

    def test_an_answer_to_a_different_question_is_ignored(self):
        self.serve(lambda query: self.answer(query, records=[self.record()],
                                             question=connectivity.dns_question('elsewhere.example')))
        self.assertIsNone(self.ask())

    def test_an_answer_with_another_id_is_ignored(self):
        self.serve(lambda query: self.answer(query, records=[self.record()], ident=b'\xff\xfe'))
        self.assertIsNone(self.ask())

    def test_a_short_packet_is_ignored(self):
        self.serve(lambda query: b'\x00')
        self.assertIsNone(self.ask())

    def test_a_packet_that_promises_more_than_it_carries_gives_nothing(self):
        self.serve(lambda query: self.answer(query, records=[self.record()], count=4))
        self.assertEqual(self.ask(), [], 'a truncated record is read as no address, never guessed at')

    def test_a_record_that_claims_a_length_past_the_packet_gives_nothing(self):
        broken = b'\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x1e\xff\xff\x01\x02'
        self.serve(lambda query: self.answer(query, records=[broken], count=1))
        self.assertEqual(self.ask(), [])

    def test_each_question_carries_its_own_id(self):
        self.assertIsNone(connectivity.public_addresses(self.NAME, servers=(), timeout=.01),
                          'with no resolver to ask, nothing is resolved')
        self.serve(lambda query: self.answer(query, records=[self.record()]))
        self.ask()
        self.serve(lambda query: self.answer(query, records=[self.record()]))
        self.ask()
        self.assertNotEqual(self.received[0][:2], self.received[1][:2])

    def test_a_name_that_is_not_a_name_is_refused_without_a_packet(self):
        for bad in ('', '.', 'x' * 64 + '.example', 'a.' * 200 + 'example', 'h\u00f6.example'):
            with self.subTest(bad):
                self.assertEqual(connectivity.public_addresses(bad, servers=('127.0.0.1',), timeout=.01), [])
        self.assertEqual(self.received, [], 'nothing was sent anywhere')

    def test_the_question_builder_refuses_what_is_not_a_hostname(self):
        for bad in ('', '.', 'x' * 64, 'a.' * 200 + 'example'):
            with self.subTest(bad):
                with self.assertRaises(ValueError):
                    connectivity.dns_question(bad)

    def test_the_record_reader_refuses_a_truncated_name(self):
        question = connectivity.dns_question('abc.example')
        # One answer promised, and a label that claims more bytes than the packet holds.
        packet = b'\x00' * 6 + (1).to_bytes(2, 'big') + b'\x00' * 4 + question + b'\x05ab'
        with self.assertRaises(ValueError):
            connectivity.answer_addresses(packet, question)


    # ---- What the reader will not spend: one datagram, so many records, so many labels.

    def test_nothing_longer_than_one_datagram_is_read(self):
        question = connectivity.dns_question(self.NAME)
        filler = self.record() * 400
        packet = (b'\x00' * 6 + (400).to_bytes(2, 'big') + b'\x00' * 4 + question + filler)
        self.assertGreater(len(packet), connectivity.MAX_REPLY)
        with self.assertRaises(ValueError):
            connectivity.answer_addresses(packet, question)

    def test_only_the_first_few_records_are_read_however_many_are_promised(self):
        question = connectivity.dns_question(self.NAME)
        records = [self.record('203.0.113.%d' % (index + 1)) for index in range(40)]
        packet = (b'\x00' * 6 + (40).to_bytes(2, 'big') + b'\x00' * 4 + question
                  + b''.join(records))
        self.assertLessEqual(len(packet), connectivity.MAX_REPLY)
        found = connectivity.answer_addresses(packet, question)
        self.assertEqual(len(found), connectivity.MAX_RECORDS)
        self.assertEqual(found[0], '203.0.113.1')

    def test_a_name_made_of_endless_labels_is_refused_rather_than_walked(self):
        # Every label one byte long, so the name never ends inside the packet it was given.
        packet = b'\x01a' * (connectivity.MAX_LABELS + 20)
        with self.assertRaises(ValueError):
            connectivity._skip_name(packet, 0)

    def test_a_pointer_is_the_end_of_a_name_and_is_never_followed(self):
        # A pointer back to itself: following one would loop, so none is ever followed.
        self.assertEqual(connectivity._skip_name(b'\xc0\x00rest', 0), 2)


class VerifyPublicOriginTests(unittest.TestCase):
    """The check that the new address reaches this computer. No network: the public resolver and
    the connection are replaced, so what is tested is what the check accepts and refuses."""

    NAME = 'fixture-only-address.trycloudflare.com'

    def setUp(self):
        self.nonce = 'a' * 32
        self.secret = b'fixture-secret-32-bytes-exactly!'
        self.proof = hmac.new(self.secret, self.nonce.encode(), hashlib.sha256).hexdigest()
        self.asked = []
        self.asked_dns = []
        self.interval = patch.object(connectivity, 'VERIFY_INTERVAL', .01)
        self.interval.start()
        self.addCleanup(self.interval.stop)

    def run_check(self, replies, *, addresses=('203.0.113.1',), timeout=.2, should_stop=None):
        """addresses: what the public resolvers say -- a list, [] for "no such address", or None
        for no answer at all, which is the only case that uses this computer's own resolver."""
        queued = list(replies)
        case = self

        class Connection:
            def __init__(self, hostname, address, timeout, context):
                self.hostname, self.address, self.timeout = hostname, address, timeout
                self.context = context
                self.sent = None

            def request(self, method, path, body=None, headers=None):
                self.sent = {'method': method, 'path': path, 'body': body, 'headers': headers}
                case.asked.append(dict(self.sent, hostname=self.hostname, address=self.address,
                                       context=self.context))

            def getresponse(self):
                if not queued:
                    raise OSError('no more fixtures')
                reply = queued.pop(0)
                if isinstance(reply, Exception):
                    raise reply
                return reply

            def close(self):
                pass

        def publicly(name, **kwargs):
            self.asked_dns.append(name)
            return None if addresses is None else list(addresses)

        with patch.object(connectivity, '_DirectHTTPS', Connection), \
             patch.object(connectivity, 'public_addresses', side_effect=publicly):
            return connectivity.verify_public_origin(ORIGIN, self.nonce, self.secret, timeout,
                                                     should_stop or (lambda: False))

    def test_accepts_only_this_computer_s_own_proof(self):
        self.assertTrue(self.run_check([Reply(200, json.dumps({'proof': self.proof}))]))
        self.assertEqual(len(self.asked), 1)
        asked = self.asked[0]
        # A POST to the address a public resolver gave, presenting the name it gave it for.
        self.assertEqual((asked['method'], asked['path']), ('POST', '/api/origin-check'))
        self.assertEqual(asked['address'], '203.0.113.1')
        self.assertEqual(asked['hostname'], self.NAME)
        self.assertEqual(json.loads(asked['body']), {'nonce': self.nonce})
        self.assertEqual(self.asked_dns, [self.NAME], 'the name is checked with a public resolver')
        # The certificate is still checked, and against the name, not the address.
        self.assertTrue(asked['context'].check_hostname)
        self.assertEqual(asked['context'].verify_mode, ssl.CERT_REQUIRED)

    def test_the_request_is_shaped_the_way_the_server_demands_of_a_public_post(self):
        """A public POST is refused unless it is application/json and carries the host's own
        origin, and a duplicate header is refused outright, so Host is sent once, by us."""
        self.run_check([Reply(200, json.dumps({'proof': self.proof}))])
        headers = self.asked[0]['headers']
        self.assertEqual(headers['Content-Type'], 'application/json')
        self.assertEqual(headers['Origin'], ORIGIN)
        self.assertEqual(headers['Host'], self.NAME)
        self.assertEqual(len([name for name in headers if name.lower() == 'host']), 1)

    def test_refuses_a_wrong_proof_however_well_formed(self):
        wrong = [Reply(200, json.dumps({'proof': 'f' * 64})), Reply(200, json.dumps({'proof': ''})),
                 Reply(200, '{}'), Reply(200, 'not json'), Reply(404, '{}'),
                 Reply(302, json.dumps({'proof': self.proof})),
                 Reply(200, json.dumps({'proof': self.proof[:-1]}))]
        self.assertFalse(self.run_check(wrong + [OSError('closed')] * 60))

    def test_an_answer_from_somewhere_else_is_not_an_answer(self):
        """A redirect is not followed and is not a 200, so it cannot stand in for the proof --
        even when whatever it points at would have answered correctly."""
        self.assertFalse(self.run_check([Reply(302, json.dumps({'proof': self.proof}))] * 60))

    def test_waits_through_a_name_that_has_not_propagated_yet(self):
        self.assertFalse(self.run_check([], addresses=[]))
        self.assertEqual(self.asked, [], 'no request is sent to a name that does not resolve')
        self.assertTrue(self.asked_dns, 'and it keeps asking the public resolvers')

    def test_a_network_that_blocks_dns_is_given_time_before_this_computer_is_asked(self):
        """Nothing answered, so this computer's own resolver is all that is left -- but asking
        it early is what caches the miss a phone on this Wi-Fi would then inherit, so it is
        left alone until a name that is merely on its way would have arrived."""
        self.assertFalse(self.run_check([OSError('unresolved')] * 60, addresses=None, timeout=.2))
        self.assertEqual(self.asked, [], 'nothing asks this computer during the grace period')
        self.assertTrue(self.asked_dns, 'the public resolvers are asked throughout')

    def test_only_a_network_that_blocks_dns_asks_this_computer_s_own_resolver(self):
        """Once the grace period is up there is genuinely nothing else to ask, so the name
        itself is handed to the connection and this computer resolves it, cached miss and all."""
        with patch.object(connectivity, 'BLOCKED_GRACE', 0):
            self.assertFalse(self.run_check([OSError('unresolved')] * 60, addresses=None))
        self.assertTrue(self.asked, 'the request is attempted rather than given up on')
        self.assertEqual({entry['address'] for entry in self.asked}, {self.NAME})

    def test_every_address_the_resolver_gave_is_tried(self):
        others = ['203.0.113.1', '203.0.113.2', '203.0.113.3']
        self.assertTrue(self.run_check([OSError('one'), OSError('two'),
                                        Reply(200, json.dumps({'proof': self.proof}))],
                                       addresses=others))
        self.assertEqual([entry['address'] for entry in self.asked], others)

    def test_more_addresses_than_that_are_not_all_tried_in_one_round(self):
        many = ['203.0.113.%d' % number for number in range(1, 9)]
        self.assertFalse(self.run_check([OSError('closed')] * 200, addresses=many, timeout=.05))
        self.assertLessEqual(len({entry['address'] for entry in self.asked}),
                             connectivity.ADDRESS_TRIES)

    def test_a_connection_that_is_going_away_stops_the_check_at_once(self):
        self.assertFalse(self.run_check([], should_stop=lambda: True, timeout=60))
        self.assertEqual(self.asked_dns, [])
        self.assertEqual(self.asked, [])

    def test_an_origin_that_is_not_a_plain_https_origin_is_refused(self):
        for bad in ('', 'http://x.trycloudflare.com', 'https://x.trycloudflare.com/path',
                    'https://user@x.trycloudflare.com/', 'not a url'):
            with self.subTest(bad):
                self.assertFalse(connectivity.verify_public_origin(bad, self.nonce, self.secret,
                                                                   .05, lambda: False))
        self.assertEqual(self.asked_dns, [], 'nothing was looked up')


class QuickTunnelTests(unittest.TestCase):
    def setUp(self):
        self.origins = []
        self.connector = Connector()
        # The address is never offered until this computer has answered on it. Nothing here
        # touches the network: the check is handed in, and records what it was asked.
        self.checks = []
        self.verify_result = True
        self.verify_gate = threading.Event()
        self.verify_gate.set()

        def verify(origin, nonce, secret, timeout, should_stop):
            self.checks.append({'origin': origin, 'nonce': nonce, 'secret': secret,
                                'timeout': timeout, 'should_stop': should_stop})
            self.verify_gate.wait(3)
            return self.verify_result

        self.verify = verify
        self.tunnel = connectivity.QuickTunnel(4380, self.origins.append, startup_timeout=.4,
                                               stop_timeout=.05, verify_timeout=.3, verify=verify)
        self.patches = [patch.object(connectivity, 'connector_executable', return_value='/fixture/cloudflared'),
                        patch.object(connectivity.Path, 'is_file', return_value=False),
                        patch.object(connectivity.subprocess, 'Popen', return_value=self.connector)]
        self.mocks = [p.start() for p in self.patches]

    def tearDown(self):
        self.tunnel.stop()
        for p in reversed(self.patches):
            p.stop()

    def until(self, check):
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline and not check():
            time.sleep(.01)
        self.assertTrue(check(), self.tunnel.status())

    def ready(self):
        self.tunnel.start()
        self.connector.stdout.write_log('| ' + ORIGIN + ' |\n')
        self.connector.stdout.write_log('2026 INF Registered tunnel connection connIndex=0\n')
        self.until(lambda: self.tunnel.status()['state'] == 'ready')

    def starting_check(self):
        """Hold the next verification open and return the request it is waiting on."""
        self.verify_gate.clear()
        seen = len(self.checks)
        self.tunnel.start()
        self.connector.stdout.write_log('| ' + ORIGIN + ' |\n')
        self.connector.stdout.write_log('2026 INF Registered tunnel connection connIndex=0\n')
        self.until(lambda: len(self.checks) > seen)
        return self.checks[-1]

    # ---- The address is not offered to anybody until it answers here.

    def test_address_is_not_ready_until_this_computer_answers_on_it(self):
        check = self.starting_check()
        status = self.tunnel.status()
        self.assertEqual(status['state'], 'verifying')
        self.assertTrue(self.tunnel.enabled, 'the connection is running, just not offered yet')
        self.assertEqual(check['origin'], ORIGIN)
        self.assertEqual(check['timeout'], .3)
        # The server has to know the address before the check can reach it.
        self.assertEqual(self.origins, [ORIGIN])
        self.verify_gate.set()
        self.until(lambda: self.tunnel.status()['state'] == 'ready')

    # ---- Stage two: this computer's own resolver, and not one question before its turn.

    def test_this_computer_is_never_asked_to_resolve_the_name_before_the_address_answers(self):
        """The first question about a brand-new name is a miss, and a resolver keeps that miss
        for the zone's negative TTL -- 60 s on trycloudflare. A phone on this Wi-Fi asks the
        same resolver, so one early question here would hand the phone a minute of failure.
        """
        asked = []
        self.tunnel.look_up = lambda name: asked.append(name) or True
        check = self.starting_check()
        time.sleep(.15)
        self.assertEqual(asked, [], 'nothing is asked while the address is still being checked')
        self.assertEqual(self.tunnel.status()['local_dns'], '')
        self.verify_gate.set()
        self.until(lambda: self.tunnel.status()['local_dns'] == 'ok')
        self.assertEqual(asked, [check['origin'].split('//', 1)[-1]],
                         'and then exactly one question, for the name that just answered')

    def test_the_wifi_caveat_stays_until_this_computer_resolves_the_name(self):
        answers = [False, False, True]
        asked = []

        def look_up(name):
            asked.append(time.monotonic())
            return answers.pop(0) if answers else True

        self.tunnel.look_up = look_up
        with patch.object(connectivity, 'LOCAL_RETRY_AFTER_MISS', .15):
            self.ready()
            self.until(lambda: self.tunnel.status()['local_dns'] == 'pending')
            self.assertEqual(self.tunnel.status()['state'], 'ready',
                             'the address answers, so it is ready either way')
            self.until(lambda: self.tunnel.status()['local_dns'] == 'ok')
        self.assertEqual(len(asked), 3)
        gaps = [later - earlier for earlier, later in zip(asked, asked[1:])]
        self.assertTrue(all(gap >= .14 for gap in gaps),
                        'a miss is not re-asked before it can have expired: %r' % gaps)

    def test_a_resolver_that_fails_does_not_take_the_connection_down(self):
        def look_up(name):
            raise OSError('resolver gone')

        self.tunnel.look_up = look_up
        self.ready()
        self.until(lambda: self.tunnel.status()['local_dns'] == 'pending')
        time.sleep(.1)
        self.assertEqual(self.tunnel.status()['state'], 'ready')

    def test_the_check_answers_only_its_own_nonce_and_only_while_it_is_pending(self):
        check = self.starting_check()
        expected = hmac.new(check['secret'], check['nonce'].encode(), hashlib.sha256).hexdigest()
        self.assertEqual(self.tunnel.answer_check(check['nonce']), expected)
        self.assertRegex(expected, r'^[0-9a-f]{64}$')
        for wrong in ('', 'x', check['nonce'][:-1], check['nonce'] + 'a', None, 0):
            self.assertEqual(self.tunnel.answer_check(wrong), '', repr(wrong))
        self.verify_gate.set()
        self.until(lambda: self.tunnel.status()['state'] == 'ready')
        self.assertEqual(self.tunnel.answer_check(check['nonce']), '', 'nothing to answer once ready')

    def test_a_stopped_connection_answers_no_check(self):
        check = self.starting_check()
        self.tunnel.stop()
        self.assertEqual(self.tunnel.answer_check(check['nonce']), '')
        self.verify_gate.set()

    def test_every_attempt_uses_a_fresh_nonce_and_secret(self):
        first = self.starting_check()
        self.verify_gate.set()
        self.until(lambda: self.tunnel.status()['state'] == 'ready')
        self.tunnel.stop()
        self.connector = Connector()
        self.mocks[2].return_value = self.connector
        second = self.starting_check()
        self.assertNotEqual(first['nonce'], second['nonce'])
        self.assertNotEqual(first['secret'], second['secret'])
        self.verify_gate.set()

    def test_an_address_that_never_answers_fails_and_is_revoked(self):
        self.verify_result = False
        self.tunnel.start()
        self.connector.stdout.write_log('| ' + ORIGIN + ' |\n')
        self.connector.stdout.write_log('2026 INF Registered tunnel connection connIndex=0\n')
        self.until(lambda: self.tunnel.status()['state'] == 'failed')
        status = self.tunnel.status()
        self.assertEqual(status['code'], 'TUNNEL_UNREACHABLE')
        self.assertEqual(status['origin'], '')
        self.assertFalse(self.tunnel.enabled)
        self.assertEqual(self.origins, [ORIGIN, ''], 'the origin it registered is withdrawn again')
        self.until(lambda: self.connector.poll() is not None)

    def test_command_loopback_no_shell_and_readiness(self):
        with patch.dict(os.environ, {'TUNNEL_TOKEN': 'fixture-secret', 'TUNNEL_URL': 'http://wrong-origin', 'NO_AUTOUPDATE': 'false'}):
            self.ready()
        args, kwargs = self.mocks[2].call_args
        self.assertEqual(args[0], ['/fixture/cloudflared', 'tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:4380'])
        self.assertFalse(kwargs['shell'])
        self.assertEqual(kwargs['stderr'], subprocess.STDOUT)
        self.assertEqual(kwargs['stdin'], subprocess.DEVNULL)
        self.assertNotIn('TUNNEL_TOKEN', kwargs['env'])
        self.assertNotIn('TUNNEL_URL', kwargs['env'])
        self.assertEqual(kwargs['env']['NO_AUTOUPDATE'], 'true')
        self.assertEqual(self.origins, [ORIGIN])
        self.assertFalse(self.tunnel.status()['phone_verified'])
        self.assertTrue(self.tunnel.enabled)
        self.tunnel.start()
        self.assertEqual(self.mocks[2].call_count, 1)

    def test_url_without_edge_registration_is_not_ready(self):
        self.tunnel.start()
        self.connector.stdout.write_log('| ' + ORIGIN + ' |\n')
        time.sleep(.07)
        self.assertEqual(self.tunnel.status()['state'], 'starting')
        self.assertEqual(self.origins, [])
        self.until(lambda: self.tunnel.status()['state'] == 'failed')
        self.until(lambda: self.connector.poll() is not None)
        self.assertEqual(self.tunnel.status()['origin'], '')
        self.assertEqual(self.tunnel.status()['code'], 'TUNNEL_TIMEOUT')

    def test_exit_revokes_origin_and_does_not_leak_logs(self):
        self.ready()
        self.connector.stdout.write_log('PRIVATE_TOKEN=fixture-do-not-show https://evil.example/secret\n')
        self.connector.finish(1)
        self.until(lambda: self.tunnel.status()['state'] == 'failed')
        self.assertEqual(self.origins, [ORIGIN, ''])
        self.assertEqual(self.tunnel.status()['origin'], '')
        # Whichever the monitor sees first: the process exit, or its output closing.
        self.assertIn(self.tunnel.status()['code'], ('TUNNEL_ENDED', 'TUNNEL_SILENT'))
        self.assertNotIn('fixture-do-not-show', json.dumps(self.tunnel.status()))

    def test_stop_escalates_only_own_process_and_clears_trust(self):
        self.connector.ignore_terminate = True
        self.ready()
        result = self.tunnel.stop()
        self.assertEqual(result['state'], 'stopped')
        self.assertEqual(result['code'], '')
        self.assertFalse(self.tunnel.enabled)
        self.assertEqual(self.origins, [ORIGIN, ''])
        self.assertEqual(self.connector.terminations, 1)
        self.assertEqual(self.connector.kills, 1)
        self.assertEqual(self.tunnel.stop()['state'], 'stopped')
        self.assertEqual(self.origins, [ORIGIN, ''])

    def test_restart_does_not_reuse_stale_origin(self):
        self.ready()
        self.tunnel.stop()
        old = self.connector
        self.connector = Connector()
        self.mocks[2].return_value = self.connector
        self.assertEqual(self.tunnel.start()['state'], 'starting')
        old.stdout.write_log('| https://stale.trycloudflare.com |\n')
        self.connector.stdout.write_log('| https://fresh.trycloudflare.com |\nRegistered tunnel connection\n')
        self.until(lambda: self.tunnel.status()['state'] == 'ready')
        self.assertEqual(self.origins, [ORIGIN, '', 'https://fresh.trycloudflare.com'])

    def test_missing_cli_has_install_instructions_and_no_process(self):
        self.mocks[0].return_value = None
        status = self.tunnel.start()
        self.assertEqual(status['state'], 'failed')
        self.assertFalse(status['installed'])
        self.assertIn('install cloudflared', status['message'])
        self.assertEqual(status['code'], 'TUNNEL_CONNECTOR_MISSING')
        self.assertTrue(status['install_url'].startswith('https://developers.cloudflare.com/'))
        self.mocks[2].assert_not_called()
        self.assertEqual(self.origins, [])

    def test_unused_stop_and_missing_connector_do_not_touch_manual_origin(self):
        manual = {'origin': 'https://manual.example'}
        self.tunnel.on_origin = lambda origin: manual.update(origin=origin)
        self.tunnel.stop()
        self.mocks[0].return_value = None
        self.tunnel.start()
        self.tunnel.stop()
        self.assertEqual(manual['origin'], 'https://manual.example')

    def test_existing_configuration_is_not_modified(self):
        self.mocks[1].return_value = True
        self.assertEqual(self.tunnel.start()['state'], 'failed')
        self.assertIn('not modify', self.tunnel.status()['message'])
        self.assertEqual(self.tunnel.status()['code'], 'TUNNEL_CONFIG_CONFLICT')
        self.mocks[2].assert_not_called()

    def test_strict_origin_parsing_rejects_suffix_paths_credentials_and_ports(self):
        for value in ['http://good.trycloudflare.com', 'https://good.trycloudflare.com.evil.test',
                      'https://good.trycloudflare.com/path', 'https://good.trycloudflare.com?x=1',
                      'https://good.trycloudflare.com#frag', 'https://good.trycloudflare.com:443',
                      'https://user@good.trycloudflare.com', 'https://-bad.trycloudflare.com',
                      'https://bad-.trycloudflare.com', 'https://a.b.trycloudflare.com']:
            self.assertEqual(connectivity.reported_origin('visit ' + value + ' now'), '')
        self.assertEqual(connectivity.reported_origin('| ' + ORIGIN + ' |'), ORIGIN)
        self.assertEqual(connectivity.reported_origin('"' + ORIGIN + '"'), ORIGIN)

    def test_bounded_long_log_line_discard_and_split_url(self):
        self.tunnel.start()
        self.connector.stdout.write_log('x' * 20000 + ORIGIN + '\n')
        self.connector.stdout.write_log('| https://fixture-only-')
        self.connector.stdout.write_log('address.trycloudflare.com |\n')
        self.connector.stdout.write_log('Registered tunnel connection\n')
        self.until(lambda: self.tunnel.status()['state'] == 'ready')
        self.assertEqual(self.origins, [ORIGIN])

    def test_callback_failure_revokes_and_terminates(self):
        def callback(origin):
            self.origins.append(origin)
            if origin:
                raise ValueError('fixture private callback failure')
        self.tunnel.on_origin = callback
        self.tunnel.start()
        self.connector.stdout.write_log('| ' + ORIGIN + ' |\nRegistered tunnel connection\n')
        self.until(lambda: self.tunnel.status()['state'] == 'failed')
        self.until(lambda: self.connector.poll() is not None)
        self.assertEqual(self.origins, [ORIGIN, ''])
        self.assertNotIn('private', self.tunnel.status()['message'])
        self.assertEqual(self.tunnel.status()['code'], 'TUNNEL_ORIGIN_FAILED')

    def test_process_launch_failure_is_sanitized(self):
        self.mocks[2].side_effect = OSError('fixture PRIVATE_TOKEN=must-not-appear')
        status = self.tunnel.start()
        self.assertEqual(status['state'], 'failed')
        self.assertEqual(status['code'], 'TUNNEL_START_FAILED')
        self.assertNotIn('PRIVATE_TOKEN', json.dumps(status))

    def test_windows_uses_owned_popen_without_shell_or_pid_commands(self):
        windows_os = SimpleNamespace(name='nt', environ=os.environ)
        with patch.object(connectivity, 'os', windows_os), patch.object(connectivity.subprocess, 'CREATE_NO_WINDOW', 134217728, create=True):
            self.ready()
        kwargs = self.mocks[2].call_args.kwargs
        self.assertEqual(kwargs['creationflags'], 134217728)
        self.assertNotIn('start_new_session', kwargs)
        self.assertFalse(kwargs['shell'])

    @unittest.skipIf(os.name == 'nt', 'Executable-script fixture is POSIX; Windows Popen contract has a separate fixture')
    def test_real_owned_child_lifecycle_without_network(self):
        self.patches[2].stop()
        self.tunnel.startup_timeout = 5
        with tempfile.TemporaryDirectory() as directory:
            script = Path(directory) / 'cloudflared-fixture'
            script.write_text('#!' + sys.executable + '\nimport sys,time\nprint("| ' + ORIGIN + ' |",file=sys.stderr,flush=True)\nprint("Registered tunnel connection",file=sys.stderr,flush=True)\ntime.sleep(60)\n')
            self.mocks[0].return_value = str(script)
            popen = subprocess.Popen
            # Interpret fixture data without executing files on the temp mount.
            with patch.object(connectivity.subprocess, 'Popen', side_effect=lambda argv, **kwargs:popen([sys.executable, str(script), *argv[1:]], **kwargs)):
                self.tunnel.start()
            self.until(lambda: self.tunnel.status()['state'] == 'ready')
            child = self.tunnel._process
            self.assertIsNone(child.poll())
            self.assertEqual(self.tunnel.stop()['state'], 'stopped')
            self.assertIsNotNone(child.poll())
            self.assertEqual(self.origins, [ORIGIN, ''])

    def test_invalid_ports_cannot_redirect_upstream(self):
        for port in (0, 65536, True, 'http://evil.test'):
            with self.assertRaises(ValueError):
                connectivity.QuickTunnel(port, self.origins.append)


if __name__ == '__main__':
    unittest.main()


class RelayAddress(unittest.TestCase):
    """What may be stored as a relay address. Nothing here connects to anything."""

    def test_an_https_origin_is_kept_and_normalised(self):
        import connectivity
        self.assertEqual(connectivity.relay_origin('https://relay.example.workers.dev'),
                         'https://relay.example.workers.dev')
        self.assertEqual(connectivity.relay_origin('  https://Relay.Example.Workers.Dev/  '),
                         'https://relay.example.workers.dev')
        self.assertEqual(connectivity.relay_origin('https://relay.example.com:8443'),
                         'https://relay.example.com:8443')

    def test_empty_means_no_relay(self):
        import connectivity
        for value in ('', '   ', None):
            self.assertEqual(connectivity.relay_origin(value), '')

    def test_anything_that_is_not_a_bare_https_origin_is_refused(self):
        import connectivity
        from errors import ApiError
        for value in ('http://relay.example.com', 'ws://relay.example.com', 'wss://relay.example.com',
                      'https://user:secret@relay.example.com', 'https://relay.example.com/r/abc',
                      'https://relay.example.com/?code=1', 'https://relay.example.com#token',
                      'relay.example.com', 'not a url', 'https://', 'file:///etc/passwd',
                      'https://' + 'a' * 300 + '.com'):
            with self.subTest(value[:40] if value else value), self.assertRaises(ApiError) as caught:
                connectivity.relay_origin(value)
            self.assertEqual(caught.exception.code, 'RELAY_ADDRESS_INVALID')

    def test_an_address_only_this_computer_can_reach_is_refused(self):
        """Storing one would look like it worked; a phone's localhost is the phone."""
        import connectivity
        from errors import ApiError
        for value in ('https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://box.local'):
            with self.subTest(value), self.assertRaises(ApiError) as caught:
                connectivity.relay_origin(value)
            self.assertEqual(caught.exception.code, 'RELAY_ADDRESS_INVALID')

    def test_the_message_does_not_repeat_what_was_typed(self):
        """An error is read aloud and logged; it does not need to carry the address back."""
        import connectivity
        from errors import ApiError
        try:
            connectivity.relay_origin('https://relay.example.com/secret-path')
        except ApiError as error:
            self.assertNotIn('secret-path', str(error))
        else:
            self.fail('expected a refusal')
