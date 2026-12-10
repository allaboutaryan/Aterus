"""Continue laptop sessions: metadata-only readers of each agent's own session store, resume and
fork flags checked against --help, and the conflict guard in hub.start.

Every store here is synthetic, built in a temporary HOME. No real agent store is read and no
real agent runs."""
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agents  # noqa: E402
import aterus  # noqa: E402
from errors import ApiError  # noqa: E402

U1 = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
U2 = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c'
U3 = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d'
SECRET = 'PLEASE NEVER RETURN THIS PROMPT TEXT'


class StoreCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(os.path.realpath(self.temp.name))
        self.home = root / 'home'
        self.home.mkdir()
        self.cwd = root / 'workspace' / 'app'
        self.cwd.mkdir(parents=True)
        self.other = root / 'workspace' / 'other'
        self.other.mkdir()
        patcher = patch.dict(os.environ, {'HOME': str(self.home)})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.temp.cleanup)

    def write(self, path, text, age=0):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        stamp = time.time() - age
        os.utime(path, (stamp, stamp))
        return path

    def assert_no_content(self, result):
        text = json.dumps(result)
        self.assertNotIn(SECRET, text)
        self.assertNotIn(str(self.home), text, 'no store paths')
        self.assertNotIn(str(self.cwd), text, 'no absolute folders')
        for item in result['items']:
            self.assertLessEqual(set(item), {'id', 'updated', 'active', 'name', 'latest'})


class ClaudeStoreTests(StoreCase):
    def folder(self, cwd):
        return self.home / '.claude' / 'projects' / ''.join(c if c.isalnum() else '-' for c in str(cwd))

    def test_names_and_times_only(self):
        folder = self.folder(self.cwd)
        self.write(folder / (U1 + '.jsonl'), json.dumps({'type': 'user', 'message': SECRET}) + '\n', age=3600)
        self.write(folder / (U2 + '.jsonl'), json.dumps({'type': 'user', 'message': SECRET}) + '\n', age=10)
        self.write(folder / 'notes.txt', SECRET)
        self.write(folder / '-rf.jsonl', '')
        self.write(self.folder(self.other) / (U3 + '.jsonl'), '')
        (folder / (U3 + '.jsonl')).symlink_to(self.folder(self.other) / (U3 + '.jsonl'))
        result = agents.native_sessions('claude', str(self.cwd))
        self.assertEqual(result['error'], '')
        self.assertEqual([item['id'] for item in result['items']], [U2, U1], 'newest first; links and other names skipped')
        self.assertEqual([item['active'] for item in result['items']], [True, False])
        self.assertAlmostEqual(result['items'][1]['updated'], time.time() - 3600, delta=5)
        self.assert_no_content(result)

    def test_no_store_is_an_empty_list(self):
        self.assertEqual(agents.native_sessions('claude', str(self.cwd)), {'supported': True, 'items': [], 'error': ''})

    def test_a_linked_project_folder_is_not_followed(self):
        real = self.home / 'elsewhere'
        self.write(real / (U1 + '.jsonl'), '')
        self.folder(self.cwd).parent.mkdir(parents=True)
        self.folder(self.cwd).symlink_to(real)
        self.assertEqual(agents.native_sessions('claude', str(self.cwd))['items'], [])


class CodexStoreTests(StoreCase):
    def rollout(self, uuid, cwd, day='2026/12/10', age=600, meta=None):
        first = meta if meta is not None else {'timestamp': '2026-12-10T09:14:00Z', 'type': 'session_meta',
                                               'payload': {'id': uuid, 'timestamp': '2026-12-10T09:14:00Z', 'cwd': str(cwd),
                                                           'first_user_message': SECRET, 'preview': SECRET}}
        name = 'rollout-2026-12-10T09-14-00-' + uuid + '.jsonl'
        line = first if isinstance(first, str) else json.dumps(first)
        return self.write(self.home / '.codex' / 'sessions' / day / name, line + '\n' + json.dumps({'msg': SECRET}) + '\n', age=age)

    def test_first_line_only_with_user_set_names(self):
        self.rollout(U1, self.cwd, age=7200)
        self.rollout(U2, self.cwd, day='2026/12/09', age=90000)
        self.rollout(U3, self.other)
        index = self.home / '.codex' / 'session_index.jsonl'
        self.write(index, '\n'.join([json.dumps({'id': U1, 'thread_name': 'old name', 'updated_at': 'x'}),
                                     json.dumps({'id': U1, 'thread_name': 'Login fix', 'updated_at': 'y'}),
                                     json.dumps({'id': U2, 'thread_name': '\x1b[31mbad'}), 'not json']) + '\n')
        result = agents.native_sessions('codex', str(self.cwd))
        self.assertEqual([(item['id'], item.get('name')) for item in result['items']], [(U1, 'Login fix'), (U2, None)])
        self.assert_no_content(result)

    def test_unknown_formats_fail_closed(self):
        self.rollout(U1, self.cwd, meta={'type': 'something_new', 'payload': {'id': U1, 'cwd': str(self.cwd)}})
        self.rollout(U2, self.cwd, meta={'type': 'session_meta', 'payload': {'id': U3, 'cwd': str(self.cwd)}})
        self.rollout(U3, self.cwd, meta='{"type": "session_meta", ' + '"x": "' + 'a' * (70 * 1024) + '"}')
        result = agents.native_sessions('codex', str(self.cwd))
        self.assertEqual(result['items'], [])
        self.assertTrue(result['error'], 'nothing recognised: say so instead of guessing')
        self.assert_no_content(result)

    def test_only_the_newest_are_read_and_a_miss_says_so(self):
        for number in range(agents.NATIVE_READS + 1):
            uuid = '0193a1b2-c3d4-7e5f-8a9b-%012x' % number
            self.rollout(uuid, self.other, age=10 + number)
        self.rollout(U1, self.cwd, age=10 ** 6)
        result = agents.native_sessions('codex', str(self.cwd))
        self.assertEqual((result['items'], result['error']), ([], agents.TRUNCATED))

    def test_hostile_first_lines_and_names(self):
        self.rollout(U1, self.cwd, meta='[' * 50000)
        self.rollout(U2, self.cwd)
        index = self.home / '.codex' / 'session_index.jsonl'
        self.write(index, json.dumps({'id': U2, 'thread_name': 'ok\u202egnp.exe'}) + '\n' + '[' * 50000 + '\n')
        result = agents.native_sessions('codex', str(self.cwd))
        self.assertEqual([(item['id'], item.get('name')) for item in result['items']], [(U2, None)])

    def test_a_linked_rollout_is_not_followed(self):
        target = self.rollout(U1, self.cwd)
        link = target.with_name('rollout-2026-12-10T09-14-00-' + U2 + '.jsonl')
        link.symlink_to(target)
        self.assertEqual([item['id'] for item in agents.native_sessions('codex', str(self.cwd))['items']], [U1])


class PiStoreTests(StoreCase):
    def folder(self, cwd):
        return self.home / '.pi' / 'agent' / 'sessions' / ('--' + str(cwd).lstrip('/').replace('/', '-') + '--')

    def test_documented_header_only(self):
        header = {'type': 'session', 'version': 3, 'id': U1, 'timestamp': '2026-12-10T09:14:00Z', 'cwd': str(self.cwd)}
        self.write(self.folder(self.cwd) / ('2026-12-10T09-14-00_' + U1 + '.jsonl'),
                   json.dumps(header) + '\n' + json.dumps({'type': 'message', 'text': SECRET}) + '\n', age=30)
        wrong = dict(header, id=U2, cwd=str(self.other))
        self.write(self.folder(self.cwd) / ('2026-12-10T09-15-00_' + U2 + '.jsonl'), json.dumps(wrong) + '\n')
        future = dict(header, id=U3, version=99)
        self.write(self.folder(self.cwd) / ('2026-12-10T09-16-00_' + U3 + '.jsonl'), json.dumps(future) + '\n')
        result = agents.native_sessions('pi', str(self.cwd))
        self.assertEqual([(item['id'], item['active']) for item in result['items']], [(U1, True)])
        self.assert_no_content(result)


class GeminiTests(StoreCase):
    def test_only_the_latest_session_is_offered(self):
        self.write(self.home / '.gemini' / 'tmp' / 'abc' / 'chats' / 'session-2026-12-10-ab12cd34.jsonl', SECRET)
        result = agents.native_sessions('gemini', str(self.cwd))
        self.assertEqual(result['items'], [{'id': 'latest', 'latest': True}])
        self.assert_no_content(result)


HELP = {
    ('claude', ()): '--resume --fork-session --model',
    ('codex', ()): '--no-alt-screen --model',
    ('codex', ('resume',)): 'Usage: codex resume [SESSION_ID] --no-alt-screen --model',
    ('codex', ('fork',)): 'Usage: codex fork [SESSION_ID] --model',
    ('pi', ()): '--session --fork --model',
    ('gemini', ()): '--resume --model',
}


class FlagTests(unittest.TestCase):
    def command(self, agent, resume, fork=False, help_text=None):
        lookup = help_text or (lambda name, sub=(): HELP.get((name, tuple(sub)), ''))
        with patch.object(agents.shutil, 'which', side_effect=lambda name: '/bin/' + name), patch.object(agents, 'help_text', side_effect=lookup):
            return agents.command(agent, '', resume, fork=fork)

    def test_continue_and_fork(self):
        self.assertEqual(self.command('claude', U1), ['/bin/claude', '--resume', U1])
        self.assertEqual(self.command('claude', U1, fork=True), ['/bin/claude', '--resume', U1, '--fork-session'])
        self.assertEqual(self.command('codex', U1), ['/bin/codex', 'resume', U1, '--no-alt-screen'])
        # Flags after a subcommand are checked against that subcommand's own help.
        self.assertEqual(self.command('codex', U1, fork=True), ['/bin/codex', 'fork', U1])
        self.assertEqual(self.command('pi', U1), ['/bin/pi', '--session', U1])
        self.assertEqual(self.command('pi', U1, fork=True), ['/bin/pi', '--fork', U1])
        self.assertEqual(self.command('gemini', 'latest'), ['/bin/gemini', '--resume', 'latest'])

    def test_unverified_flags_are_refused(self):
        with self.assertRaises(ValueError):
            self.command('claude', U1, fork=True, help_text=lambda name, sub=(): '--resume')
        with self.assertRaises(ValueError):
            self.command('pi', U1, help_text=lambda name, sub=(): '--model')
        with self.assertRaises(ValueError):
            self.command('gemini', 'latest', fork=True)
        with self.assertRaises(ValueError):
            self.command('kiro', 'abc', fork=True, help_text=lambda name, sub=(): '--resume-id')
        with self.assertRaises(ValueError):
            self.command('claude', '-rf')

    def test_codex_model_is_checked_against_the_subcommand(self):
        lookup = lambda name, sub=(): {(): '--model', ('resume',): 'codex resume [SESSION_ID]'}.get(tuple(sub), '')
        with patch.object(agents.shutil, 'which', side_effect=lambda name: '/bin/' + name), patch.object(agents, 'help_text', side_effect=lookup):
            with self.assertRaises(ValueError):
                agents.command('codex', 'm1', U1)


class GuardTests(StoreCase):
    """hub.start with a resume: the id must be one the store lists for this folder; an open
    Aterus session of it is refused; Claude forks if touched in the last day; Pi forks and
    Gemini refuses while the original looks active."""

    def setUp(self):
        super().setUp()
        self.hub = aterus.Hub(self.home.parent / 'data', self.cwd.parent)
        self.addCleanup(self.hub.close)
        self.started = []

        def fake_start(request, **kwargs):
            return request
        self.launched = []
        patcher = patch.object(agents.shutil, 'which', side_effect=lambda name: '/bin/' + name)
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = patch.object(agents, 'help_text', side_effect=lambda name, sub=(): HELP.get((name, tuple(sub)), ''))
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = patch.object(agents, 'agent_running_in', return_value=False)
        self.running = patcher.start()
        self.addCleanup(patcher.stop)

    def plan(self, agent, resume, mode='continue'):
        return self.hub.resume_plan(agent, str(self.cwd), resume, mode)

    def claude(self, uuid, age):
        folder = self.home / '.claude' / 'projects' / ''.join(c if c.isalnum() else '-' for c in str(self.cwd))
        self.write(folder / (uuid + '.jsonl'), '', age=age)

    def test_claude_forks_when_touched_in_the_last_day(self):
        self.claude(U1, age=3 * 86400)
        self.claude(U2, age=3600)
        self.assertEqual(self.plan('claude', U1), ('continue', ['/bin/claude', '--resume', U1]))
        self.assertEqual(self.plan('claude', U2), ('fork', ['/bin/claude', '--resume', U2, '--fork-session']))
        self.assertEqual(self.plan('claude', U1, 'fork')[0], 'fork')

    def test_an_id_not_in_this_folder_is_refused(self):
        self.claude(U1, age=10)
        for bad in (U2, 'latest', '-rf', '../' + U1):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    self.plan('claude', bad)

    def test_pi_forks_and_gemini_refuses_while_active(self):
        header = {'type': 'session', 'version': 3, 'id': U1, 'timestamp': 'x', 'cwd': str(self.cwd)}
        folder = self.home / '.pi' / 'agent' / 'sessions' / ('--' + str(self.cwd).lstrip('/').replace('/', '-') + '--')
        self.write(folder / ('t_' + U1 + '.jsonl'), json.dumps(header) + '\n', age=5000)
        self.assertEqual(self.plan('pi', U1)[0], 'continue')
        self.running.return_value = True
        self.assertEqual(self.plan('pi', U1), ('fork', ['/bin/pi', '--fork', U1]))
        with self.assertRaises(ApiError) as refused:
            self.plan('gemini', 'latest')
        self.assertEqual(refused.exception.code, 'NATIVE_SESSION_ACTIVE')
        self.running.return_value = False
        self.assertEqual(self.plan('gemini', 'latest'), ('continue', ['/bin/gemini', '--resume', 'latest']))

    def test_one_aterus_session_per_native_session(self):
        self.claude(U1, age=3 * 86400)
        self.hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                         ('s1', 'claude', 'Open', str(self.cwd), time.time(), 'running', None, '', U1))
        self.hub.live['s1'] = object()
        try:
            with self.assertRaises(ApiError) as refused:
                self.plan('claude', U1)
            self.assertEqual(refused.exception.code, 'NATIVE_SESSION_OPEN')
        finally:
            self.hub.live.pop('s1', None)
        self.assertEqual(self.plan('claude', U1)[0], 'continue', 'once that session ends it can be continued again')

    def test_a_copy_is_not_blocked_by_an_open_session(self):
        self.claude(U1, age=3 * 86400)
        self.hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                         ('s1', 'claude', 'Open', str(self.cwd), time.time(), 'running', None, '', U1))
        self.hub.live['s1'] = object()
        try:
            self.assertEqual(self.plan('claude', U1, 'fork')[0], 'fork')
            # A copy that is open does not block continuing the original.
            self.hub.execute('INSERT INTO session_resume VALUES(?,?)', ('s1', 'fork'))
            self.assertEqual(self.plan('claude', U1)[0], 'continue')
        finally:
            self.hub.live.pop('s1', None)

    def test_no_process_lookup_when_it_cannot_change_the_answer(self):
        self.claude(U1, age=3600)
        self.plan('claude', U1)
        self.running.assert_not_called()

    def test_slow_checks_run_before_the_lock(self):
        self.claude(U1, age=3 * 86400)
        request = {'agent': 'claude', 'cwd': str(self.cwd), 'resume': U1}
        self.assertEqual(self.hub.plan_start(request), ('continue', ['/bin/claude', '--resume', U1]))
        self.assertIsNone(self.hub.plan_start(dict(request, kind='login')), 'sign-in continues nothing')
        self.assertIsNone(self.hub.plan_start({'agent': 'claude'}))

    def test_a_sign_in_session_keeps_no_earlier_session_id(self):
        import hub as hub_module
        with patch.object(agents, 'login_command', return_value=['/bin/claude', 'auth', 'login']), \
                patch.object(hub_module.subprocess, 'Popen', side_effect=OSError):
            with self.assertRaises(ApiError):
                self.hub.start({'agent': 'claude', 'cwd': str(self.cwd), 'resume': U1, 'kind': 'login'})
        self.assertEqual([row['native_id'] for row in self.hub.rows('SELECT native_id FROM sessions')], [''])

    def test_fork_is_refused_where_the_agent_has_none(self):
        with self.assertRaises(ValueError):
            self.plan('gemini', 'latest', 'fork')
        with self.assertRaises(ValueError):
            self.plan('claude', U1, 'sideways')


class BusyTests(unittest.TestCase):
    def test_codex_writer_lock_is_a_stable_code(self):
        output = b'Error: thread 0193a1b2 already has an active writer\n'
        self.assertEqual(agents.problem_code('codex', output), 'NATIVE_SESSION_BUSY')


if __name__ == '__main__':
    unittest.main()
