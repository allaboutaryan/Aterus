import http.client
import io
import json
import os
import stat
from pathlib import Path
import socket
import tempfile
import threading
import time
import unittest
from email.message import Message
from types import SimpleNamespace
from unittest.mock import Mock, patch

import aterus
from pairing import PairingGate


@unittest.skipUnless(Path('/.dockerenv').exists() or Path('/run/.containerenv').exists(),
                     'Security reproductions require an isolated Docker container')
class SecurityTests(unittest.TestCase):
    def handler(self, path, body, identity=None, server=None):
        handler = aterus.Handler.__new__(aterus.Handler)
        handler.command = 'POST'
        handler.path = path
        handler.request = object()
        handler.headers = Message()
        for name, value in {'Host':'127.0.0.1:4380', 'Origin':'http://127.0.0.1:4380',
                            'Content-Type':'application/json', 'Content-Length':str(len(body))}.items():
            handler.headers[name] = value
        handler.rfile = io.BytesIO(body)
        handler.server = server or SimpleNamespace(hosts={'127.0.0.1:4380'}, origins={'http://127.0.0.1:4380'},
                                                    upload_slot=threading.BoundedSemaphore(1))
        handler.identity = lambda:identity
        handler.reply = lambda status, data, **kwargs:(status, data)
        return handler

    def test_protected_requests_reject_before_reading_body(self):
        for path in ('/api/upload', '/api/input', '/api/handoff', '/api/sessions'):
            handler = self.handler(path, b'{}')
            handler.rfile = Mock()
            self.assertEqual(handler.dispatch()[0], 401)
            handler.rfile.read.assert_not_called()
        for path in ('/', '/unknown', '/css/base.css'):
            handler = self.handler(path, b'{}')
            handler.rfile = Mock()
            self.assertEqual(handler.dispatch()[0], 404)
            handler.rfile.read.assert_not_called()

    def test_upload_budget_releases_on_invalid_body_and_allows_normal_body(self):
        handler = self.handler('/api/upload', b'x' * 40000, {'owner':True})
        handler.reply = Mock(wraps=handler.reply)
        handler.dispatch()
        self.assertEqual(handler.reply.call_args.args[0], 400)
        slot = handler.server.upload_slot
        self.assertTrue(slot.acquire(blocking=False))
        handler.rfile = Mock()
        self.assertEqual(handler.dispatch()[0], 503)
        handler.rfile.read.assert_not_called()
        slot.release()
        data = {'data':'x' * 40000}
        handler = self.handler('/api/upload', json.dumps(data).encode(), {'owner':True})
        handler.post_api = lambda path, body, device:(201, body)
        self.assertEqual(handler.dispatch(), (201, data))
        self.assertTrue(handler.server.upload_slot.acquire(blocking=False))
        handler.server.upload_slot.release()

    def test_invalid_pairing_flood_cannot_block_a_valid_code(self):
        issue = Mock()
        gate = PairingGate(issue, clock=lambda:1000)
        for _ in range(40):
            with self.assertRaises(ValueError):gate.request('invalid', 'Attacker')
        self.assertEqual(len(gate.attempts), 20)
        code = gate.create()['code']
        pending = gate.request(' ' + code.lower() + ' ', 'Phone')
        self.assertEqual(gate.status(pending['id'], pending['secret']), ({'state':'pending'}, None))
        with self.assertRaises(ValueError):gate.request(code, 'Replay')
        issue.assert_not_called()
        gate.pending = {str(i):{'expires_at':2000} for i in range(32)}
        code = gate.create()['code']
        with self.assertRaisesRegex(ValueError, 'pending'):gate.request(code, 'Phone')
        self.assertIn(code, gate.codes)

    def test_pairing_aliases_work_after_invalid_attempts(self):
        for path in ('/api/pair', '/api/pair-request'):
            gate = PairingGate(Mock(), clock=lambda:1000)
            for _ in range(20):
                with self.assertRaises(ValueError):gate.request('wrong', 'Attacker')
            code = gate.create()['code']
            server = SimpleNamespace(hosts={'127.0.0.1:4380'}, origins={'http://127.0.0.1:4380'},
                                     hub=SimpleNamespace(pair_gate=gate))
            handler = self.handler(path, json.dumps({'code':code,'name':'Phone'}).encode(), server=server)
            self.assertEqual(handler.dispatch()[0], 202)

    def test_workspace_switch_blocks_old_sessions_and_preserves_in_scope_history(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            old, current = root/'old', root/'current'
            old.mkdir();current.mkdir()
            hub = aterus.Hub(root/'data', old)
            token = hub.issue_device('Phone')
            hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                        ('old','kiro','Old',str(old),time.time(),'exited',0,'',''))
            (hub.data/'old.log').write_bytes(b'private old transcript')
            hub.close()
            hub = aterus.Hub(root/'data', current)
            try:
                self.assertIsNotNone(hub.device(token))
                with self.assertRaisesRegex(ValueError, 'outside'):hub.session('old')
                handler = aterus.Handler.__new__(aterus.Handler)
                handler.server = SimpleNamespace(hub=hub)
                handler.reply = lambda status, data:(status, data)
                for path in ('/api/files','/api/preview','/api/file','/api/output'):
                    handler.path = path + '?id=old&path=note.txt'
                    with patch('builtins.open', side_effect=AssertionError('Read outside current workspace')):
                        with self.assertRaisesRegex(ValueError, 'outside'):handler.get_api(path, {'owner':True})
                with self.assertRaisesRegex(ValueError, 'outside'):hub.upload('old', 'file.txt', 'eA==')
                with self.assertRaisesRegex(ValueError, 'outside'):hub.control('old', {'stop':True})
                with self.assertRaisesRegex(ValueError, 'outside'):
                    handler.post_api('/api/handoff', {'id':'old','context':'Continue','agent':'codex'}, {'owner':True})
                hub.status_cache = (time.monotonic(), [])
                handler.path = '/api/state'
                self.assertEqual(handler.get_api('/api/state', {'owner':True,'name':'Phone'})[1]['sessions'], [])
                hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                            ('deleted','kiro','Deleted',str(current/'deleted'),time.time(),'exited',0,'',''))
                self.assertEqual(hub.session('deleted')['id'], 'deleted')
                (current/'link').symlink_to(old, target_is_directory=True)
                self.assertFalse(hub.session_allowed({'cwd':str(current/'link')}))
                self.assertFalse(hub.session_allowed({'cwd':str(root/'current-extra')}))
                self.assertTrue(hub.session_allowed({'cwd':str(current)}))
            finally:hub.close()

    def test_directory_swap_cannot_redirect_files_or_uploads(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            project, outside = root/'project', root/'outside'
            project.mkdir();outside.mkdir()
            nested = project/'nested'
            nested.mkdir()
            (outside/'secret.txt').write_bytes(b'outside')
            hub = aterus.Hub(root/'data', project)
            try:
                hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                            ('swap','kiro','Swap',str(nested),time.time(),'exited',0,'',''))
                session = hub.session('swap')
                nested.rename(project/'original')
                nested.symlink_to(outside, target_is_directory=True)
                with self.assertRaises(ValueError):hub.open_file(session, 'secret.txt')
                # Force the swap immediately after the containment check succeeds.
                nested.unlink();(project/'original').rename(nested)
                allowed = hub.session_allowed
                def swap(record):
                    result = allowed(record)
                    nested.rename(project/'original')
                    nested.symlink_to(outside, target_is_directory=True)
                    return result
                with patch.object(hub, 'session_allowed', side_effect=swap):
                    with self.assertRaises(OSError):hub.open_file(session, 'secret.txt')
                self.assertFalse((outside/'uploads').exists())
                with self.assertRaises(ValueError):hub.upload('swap','file.txt','eA==')
            finally:hub.close()

    def test_global_admission_covers_distinct_clients(self):
        server = aterus.Server(('127.0.0.1',0), aterus.Handler)
        server.max_workers = 1
        first, second = object(), object()
        try:
            with patch.object(aterus.ThreadingHTTPServer, 'process_request'), patch.object(server, 'shutdown_request') as rejected:
                server.process_request(first, ('10.0.0.1',1))
                server.process_request(second, ('10.0.0.2',2))
                self.assertEqual(server.workers,1)
                rejected.assert_called_once_with(second)
                server.release_request(first,'10.0.0.1')
                self.assertEqual(server.workers,0)
                self.assertEqual(server.deadlines,{})
        finally:server.server_close()

    def test_a_page_load_burst_is_never_reset(self):
        """One page load opens a connection per file (HTTP/1.0) and the service worker asks for
        the shell beside it. Past the listen backlog the kernel refuses the connection itself,
        which reaches the browser as net::ERR_CONNECTION_RESET on whatever file lost -- usually
        a module, so the page comes up empty with nothing to say about why. Every connection in
        a burst must get an answer, even if the answer is 503."""
        server = aterus.Server(('127.0.0.1',0), aterus.Handler)
        server.hosts = {'127.0.0.1:' + str(server.server_address[1])}
        server.origins = {'http://' + next(iter(server.hosts))}
        server.handle_error = lambda *args:None
        burst = 64
        self.assertGreaterEqual(server.request_queue_size, burst,
                                'the backlog must hold a page load, not refuse part of it')
        answers = [None]*burst
        def ask(index):
            try:
                with socket.create_connection(server.server_address, timeout=10) as connection:
                    connection.sendall(b'GET /icon.svg HTTP/1.0\r\nHost: ' + next(iter(server.hosts)).encode() + b'\r\n\r\n')
                    answer = b''
                    while b'\r\n' not in answer:
                        block = connection.recv(4096)
                        if not block:break
                        answer += block
                    answers[index] = answer.split(b'\r\n')[0].decode('latin-1')
            except OSError as error:
                answers[index] = type(error).__name__
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            askers = [threading.Thread(target=ask, args=(index,)) for index in range(burst)]
            for asker in askers:asker.start()
            for asker in askers:asker.join(20)
        finally:
            server.shutdown();thread.join(5);server.server_close()
        for index, answer in enumerate(answers):
            self.assertIsNotNone(answer, 'connection %d never finished' % index)
            self.assertTrue(answer.startswith('HTTP/1.'),
                            'connection %d got %r instead of an answer' % (index, answer))
            self.assertIn(answer.split(' ')[1], ('200','403','503'),
                          'connection %d got %r' % (index, answer))

    def test_deadline_stops_trickled_headers_and_releases_admission(self):
        server = aterus.Server(('127.0.0.1',0), aterus.Handler)
        server.max_workers = 3
        server.max_client_workers = 2
        server.request_timeout = .3
        server.hosts = {'127.0.0.1:' + str(server.server_address[1])}
        server.origins = {'http://' + next(iter(server.hosts))}
        server.handle_error = lambda *args:None
        sockets = []
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            for _ in range(2):sockets.append(socket.create_connection(server.server_address, timeout=1))
            deadline = time.monotonic()+2
            while server.workers<2 and time.monotonic()<deadline:time.sleep(.01)
            self.assertEqual(server.workers,2)
            rejected = socket.create_connection(server.server_address, timeout=1)
            # Refused, and told so: a connection closed without a word reaches a browser as
            # net::ERR_CONNECTION_RESET on whatever file it was loading, which is how a page
            # came up with a module missing and nothing to say about why.
            answer = b''
            while True:
                block = rejected.recv(4096)
                if not block:break
                answer += block
            self.assertIn(b'503 Service Unavailable', answer)
            self.assertIn(b'Retry-After: 1', answer)
            self.assertIn(b'"BUSY"', answer)
            rejected.close()
            for _ in range(10):
                for connection in sockets:
                    try:connection.sendall(b'G')
                    except OSError:pass
                time.sleep(.05)
            deadline = time.monotonic()+2
            while server.workers and time.monotonic()<deadline:time.sleep(.01)
            self.assertEqual(server.workers,0)
            self.assertEqual(server.client_workers,{})
            self.assertEqual(server.deadlines,{})
            connection = http.client.HTTPConnection(*server.server_address, timeout=2)
            connection.request('GET','/')
            response = connection.getresponse()
            self.assertEqual(response.status,200)
            response.read();connection.close()
            slow = socket.create_connection(server.server_address,timeout=1)
            sockets.append(slow)
            host = next(iter(server.hosts))
            headers = ('POST /api/pair-status HTTP/1.0\r\nHost: '+host+'\r\nOrigin: http://'+host+
                       '\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{').encode()
            slow.sendall(headers)
            for _ in range(10):
                try:slow.sendall(b' ')
                except OSError:pass
                time.sleep(.05)
            deadline = time.monotonic()+2
            while server.workers and time.monotonic()<deadline:time.sleep(.01)
            self.assertEqual(server.workers,0)
        finally:
            for connection in sockets:connection.close()
            server.shutdown();server.server_close();thread.join(timeout=2)


class StoredSecrets(unittest.TestCase):
    """What the data folder keeps, who may read it, and what leaves when a phone is revoked.

    The database holds the hash of every device's sign-in cookie and, for each paired phone, the
    room and this computer's private key for the sealed channel. None of it is a thing to leave
    at whatever the umask happened to be.
    """

    def open_hub(self, directory):
        root = Path(directory)
        project = root / 'project'
        project.mkdir()
        return aterus.Hub(root / 'data', project)

    @unittest.skipIf(os.name == 'nt', 'POSIX modes are not how Windows decides who may read a file')
    def test_the_database_is_readable_by_this_account_only(self):
        with tempfile.TemporaryDirectory() as directory:
            hub = self.open_hub(directory)
            try:
                self.assertEqual(stat.S_IMODE((hub.data / 'aterus.db').stat().st_mode), 0o600)
                self.assertEqual(stat.S_IMODE(hub.data.stat().st_mode), 0o700)
            finally:
                hub.close()

    @unittest.skipIf(os.name == 'nt', 'POSIX modes are not how Windows decides who may read a file')
    def test_a_database_from_an_older_version_is_narrowed_when_it_is_opened(self):
        """The file predates this check on every machine that has already run Aterus."""
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            project, data = root / 'project', root / 'data'
            project.mkdir()
            data.mkdir(mode=0o700)
            (data / 'aterus.db').touch()
            os.chmod(data / 'aterus.db', 0o644)
            hub = aterus.Hub(data, project)
            try:
                self.assertEqual(stat.S_IMODE((data / 'aterus.db').stat().st_mode), 0o600)
            finally:
                hub.close()

    def test_revoking_a_device_takes_its_sealed_channel_with_it(self):
        with tempfile.TemporaryDirectory() as directory:
            hub = self.open_hub(directory)
            try:
                room, secret, peer = 'R' * 43, 'the-private-key-for-this-phone', 'the-phones-public-key'
                token = hub.issue_device('Phone', channel=(room, secret, peer))
                device = hub.device(token)
                self.assertIsNotNone(device)
                kept = hub.rows('SELECT room, secret, peer FROM devices WHERE hash=?', (device['hash'],))
                self.assertEqual([tuple(row) for row in [(r['room'], r['secret'], r['peer']) for r in kept]],
                                 [(room, secret, peer)], 'the channel is on the device row')

                hub.forget_device(device['hash'])
                self.assertEqual(hub.rows('SELECT room, secret, peer FROM devices WHERE hash=?',
                                          (device['hash'],)), [], 'the row is gone')
                self.assertEqual(hub.rows('SELECT 1 FROM devices WHERE secret=?', (secret,)), [],
                                 'and no row anywhere still holds that key')
                self.assertIsNone(hub.device(token), 'the sign-in goes with it')
            finally:
                hub.close()

    def test_a_revoked_phone_s_key_is_not_left_lying_in_the_file(self):
        """A deleted row normally leaves its bytes in a free page. For a private key that is a
        deletion in name only, so secure_delete zeroes them and this reads the file to check."""
        with tempfile.TemporaryDirectory() as directory:
            hub = self.open_hub(directory)
            secret = 'this-exact-string-is-a-private-key'
            try:
                token = hub.issue_device('Phone', channel=('R' * 43, secret, 'public'))
                device = hub.device(token)
                hub.db.commit()
                self.assertIn(secret.encode(), (hub.data / 'aterus.db').read_bytes(),
                              'the key really was written to the file, so its absence later means something')
                hub.forget_device(device['hash'])
                hub.db.commit()
                self.assertNotIn(secret.encode(), (hub.data / 'aterus.db').read_bytes(),
                                 'a revoked phone leaves no key behind in the database file')
            finally:
                hub.close()


if __name__ == '__main__':unittest.main()
