"""Known agent problems recognised in the agent's own terminal output. Fixtures only: no agent runs."""
import collections
from types import SimpleNamespace
import io
import tempfile
import time
import unittest
from pathlib import Path

import agents
import aterus

SIGN_IN = 'AGENT_SIGN_IN_REQUIRED'
CODER = 'OPENCODE_CODER_MISSING'

# One row per pattern: (agent, code, parts as in agents.PROBLEM_PATTERNS, a real line that must
# match, a near miss that must not). Every pattern in agents.py needs a row here.
CASES = [
    ('claude', SIGN_IN, ('Please run /login',),
     'Not logged in · Please run /login', 'Please run /logout to switch accounts'),
    ('claude', SIGN_IN, ('Sign in again to continue',),
     'Authentication required · Sign in again to continue', 'Sign in again later to continue'),
    ('claude', SIGN_IN, ('Failed to authenticate',),
     'Failed to authenticate. API Error: 401 Invalid authentication credentials', 'Failed to authorize this tool'),
    ('codex', SIGN_IN, ('could not be refreshed', 'sign in again'),
     'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.',
     'The file list could not be refreshed.'),
    ('codex', SIGN_IN, ('Not logged in. Run `codex login`',),
     'Not logged in. Run `codex login` or set CODEX_API_KEY.', 'Not logged in yet'),
    ('gemini', SIGN_IN, ('No authentication method selected.',),
     'No authentication method selected.', 'No authentication method changes.'),
    ('gemini', SIGN_IN, ('Failed to sign in. Message:',),
     'Failed to sign in. Message: Request had invalid authentication credentials.', 'Failed to sign in to the registry'),
    ('gemini', SIGN_IN, ('you must specify the GEMINI_API_KEY environment variable',),
     'When using Gemini API, you must specify the GEMINI_API_KEY environment variable.',
     'you may specify the GEMINI_API_KEY environment variable'),
    ('gemini', SIGN_IN, ('Please set an Auth method in your',),
     'Please set an Auth method in your settings.json or specify one of the following environment variables before running',
     'Please set an Auth header in your request'),
    ('gemini', SIGN_IN, ('Manual authorization is required but the current session is non-interactive',),
     'Manual authorization is required but the current session is non-interactive. Please run the Gemini CLI in an interactive terminal to log in.',
     'Manual authorization is required for this tool.'),
    ('opencode', SIGN_IN, ('Check credentials and configuration.',),
     'Failed to initialize provider "anthropic". Check credentials and configuration.', 'Check configuration.'),
    ('opencode', SIGN_IN, ('No providers are available',),
     'No providers are available', 'No providers were available'),
    ('opencode', SIGN_IN, ('No model is available for session',),
     'No model is available for session ses_123', 'No model is available for this prompt'),
    ('opencode', SIGN_IN, ('No provider selected',),
     'No provider selected', 'No provider selection needed'),
    ('opencode', SIGN_IN, ('to re-authenticate', 'opencode auth login'),
     'Your authentication token may be missing or expired — try running `opencode auth login <your provider URL>` to re-authenticate.',
     'Run `opencode auth login` to add a provider.'),
    ('opencode', CODER, ('agent coder not found',),
     'Error: agent coder not found', 'agent coder found'),
    ('opencode', CODER, ('no valid provider available for agent',),
     'config validation failed: no valid provider available for agent coder', 'a valid provider is available for agent coder'),
    ('pi', SIGN_IN, ('Use /login to log into a provider',),
     'Warning: No models available. Use /login to log into a provider via OAuth or API key. See:',
     'Use /logout to log out of a provider'),
    ('pi', SIGN_IN, ('No API key found for',),
     'Error: No API key found for anthropic.', 'No API keys stored'),
    ('pi', SIGN_IN, ('Credentials may have expired or network is unavailable',),
     'Error: Authentication failed for "openai". Credentials may have expired or network is unavailable.',
     'Credentials may be stored in auth.json'),
]


class PatternTests(unittest.TestCase):
    def test_every_pattern_has_a_case(self):
        listed = {(agent, code, parts) for agent, code, parts, _, _ in CASES}
        defined = {(agent, code, tuple(parts)) for agent, patterns in agents.PROBLEM_PATTERNS.items() for code, parts in patterns}
        self.assertEqual(defined, listed)

    def test_each_pattern_matches_its_line_and_not_its_near_miss(self):
        for agent, code, parts, line, near in CASES:
            with self.subTest(agent=agent, pattern=parts):
                output = ('Working on it\r\n' + line + '\r\n').encode()
                self.assertEqual(agents.problem_code(agent, output), code)
                self.assertEqual(agents.problem_code(agent, ('Working on it\r\n' + near + '\r\n').encode()), '')

    def test_patterns_belong_to_their_agent(self):
        self.assertEqual(agents.problem_code('pi', 'Not logged in · Please run /login'.encode()), '')
        self.assertEqual(agents.problem_code('claude', b'Error: agent coder not found'), '')

    def test_kiro_has_no_patterns(self):
        # Unverified for kiro-cli itself; its status check covers sign-in.
        self.assertNotIn('kiro', agents.PROBLEM_PATTERNS)
        self.assertEqual(agents.problem_code('kiro', b'You are not logged in, please log in with kiro-cli login'), '')

    def test_terminal_colour_codes_are_ignored(self):
        output = '\x1b[1m\x1b[31mNot logged in · Please run /login\x1b[0m\x1b]0;title\x07\r\n'.encode()
        self.assertEqual(agents.problem_code('claude', output), SIGN_IN)

    def test_only_the_last_8_kb_counts(self):
        # Once the problem scrolls out (for example after signing in), it is no longer reported.
        output = b'Not logged in \xc2\xb7 Please run /login\r\n' + b'x' * 8192
        self.assertEqual(agents.problem_code('claude', output), '')
        self.assertEqual(agents.problem_code('claude', b'y' * 9000 + b'\r\nPlease run /login\r\n'), SIGN_IN)

    def test_echoed_user_input_does_not_count(self):
        # Typed lines come with the log size when their first character was typed.
        typed = [(0, 'Why does it say Please run /login?')]
        echoed = b'> Why does it say Please run /login?\r\n'
        self.assertEqual(agents.problem_code('claude', echoed, typed), '')
        # The agent's own line still counts, even with the echo above it.
        self.assertEqual(agents.problem_code('claude', echoed + 'Not logged in · Please run /login\r\n'.encode(), typed), SIGN_IN)
        # Short or unrelated input never hides a real problem.
        self.assertEqual(agents.problem_code('claude', 'Not logged in · Please run /login\r\n'.encode(), [(0, 'a'), (0, 'yes')]), SIGN_IN)

    def test_typed_text_hides_only_its_own_echo(self):
        # Someone asks about the error, then the agent really prints it after the next input.
        echo = b'> Please run /login\r\nYou said: Please run /login\r\n'
        typed = [(0, 'Please run /login'), (len(echo), 'trigger')]
        self.assertEqual(agents.problem_code('claude', echo, typed), '', 'its own echo and quote are skipped')
        output = echo + 'trigger\r\nAPI Error: 401 · Please run /login\r\n'.encode()
        self.assertEqual(agents.problem_code('claude', output, typed), SIGN_IN, 'a later line from the agent still counts')

    def test_typed_offsets_follow_the_window(self):
        # The window starts at `start` in the log; offsets are positions in the whole log.
        echo = b'> Please run /login\r\n'
        self.assertEqual(agents.problem_code('claude', echo, [(10000, 'Please run /login')], start=10000), '')
        self.assertEqual(agents.problem_code('claude', echo, [(20000, 'Please run /login')], start=10000), SIGN_IN,
                         'input typed after this output cannot have echoed it')

    def test_two_part_patterns_need_both_parts_on_one_line(self):
        output = b'could not be refreshed\r\nPlease sign in again\r\n'
        self.assertEqual(agents.problem_code('codex', output), '')


class HubFixture(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        (root / 'workspace').mkdir()
        self.hub = aterus.Hub(root / 'data', root / 'workspace')
        self.hub.execute('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)',
                         ('s1', 'claude', 'Test', str(root / 'workspace'), time.time(), 'running', None, '', ''))
        self.hub.live['s1'] = object()  # only running sessions take input

    def tearDown(self):
        self.hub.live.pop('s1', None)
        self.hub.close()
        self.temp.cleanup()

    def log(self, data):
        with open(self.hub.data / 's1.log', 'ab') as stream:
            stream.write(data)

    def lines(self):
        return [text for _, text in self.hub.typed.get('s1', ())]


class HubProblemTests(HubFixture):
    def test_problem_reads_the_session_log(self):
        self.assertEqual(self.hub.problem('s1'), '')
        self.log('Not logged in · Please run /login\r\n'.encode())
        self.assertEqual(self.hub.problem('s1'), SIGN_IN)
        self.log(b'Signed in. Welcome back.\r\n' + b'.' * 8192)
        self.assertEqual(self.hub.problem('s1'), '', 'clears once the line leaves the last 8 KB')

    def test_sign_in_sessions_report_no_problem(self):
        # The agent's own sign-in flow talks about signing in; that is not a problem to flag.
        self.log(b'Please run /login\r\n')
        self.hub.login_sessions.add('s1')
        self.assertEqual(self.hub.problem('s1'), '')

    def test_typed_input_is_remembered_in_memory_only_and_capped(self):
        secret = 'typed-fixture-do-not-store'
        for i in range(30):
            self.hub.remember_input('s1', '%s %d\r' % (secret, i))
        typed = self.hub.typed['s1']
        self.assertIsInstance(typed, collections.deque)
        self.assertEqual(len(typed), 20, 'only the last 20 lines')
        self.assertEqual(self.lines()[-1], secret + ' 29')
        self.hub.remember_input('s1', 'Please run /login\r')
        self.log(b'> Please run /login\r\n')
        self.assertEqual(self.hub.problem('s1'), '', 'the echo of typed input is skipped')
        self.hub.live.pop('s1')
        self.hub.close()
        for path in Path(self.temp.name).rglob('*'):
            if path.is_file():
                self.assertNotIn(secret.encode(), path.read_bytes(), 'typed input never reaches disk: %s' % path.name)

    def test_one_typed_line_is_bounded(self):
        self.hub.remember_input('s1', 'x' * 20000)
        self.hub.remember_input('s1', '\r')
        self.hub.remember_input('s1', 'y' * 20000 + '\r')
        self.assertEqual(self.lines(), ['x' * 400, 'y' * 400])

    def test_keystrokes_make_one_line(self):
        # The terminal sends every key on its own; the echo appears before Enter is pressed.
        for key in 'Please run /login':
            self.hub.remember_input('s1', key)
        self.log(b'> Please run /login')
        self.assertEqual(self.hub.problem('s1'), '', 'a line still being typed is its own echo too')
        self.hub.remember_input('s1', '\r')
        self.assertEqual(self.lines(), ['Please run /login'])
        # Backspace and Ctrl-U edit the line; arrow keys and other escape sequences are not text.
        self.hub.remember_input('s1', 'ab\x15Pleasx\x7fe\x1b[D\x1b[C run\x08n /login\r')
        self.assertEqual(self.lines()[-1], 'Please run /login')

    def test_a_later_agent_line_counts_after_a_typed_question(self):
        self.hub.remember_input('s1', 'Please run /login\r')
        self.log(b'> Please run /login\r\nYou said: Please run /login\r\n')
        self.assertEqual(self.hub.problem('s1'), '')
        self.hub.remember_input('s1', 'trigger\r')
        self.log('trigger\r\nAPI Error: 401 · Please run /login\r\n'.encode())
        self.assertEqual(self.hub.problem('s1'), SIGN_IN)

    def test_a_pasted_block_shares_one_echo_region(self):
        self.hub.remember_input('s1', 'first line\nPlease run /login\nlast line\r')
        self.log(b'> first line\r\n> Please run /login\r\n> last line\r\n')
        self.assertEqual(self.hub.problem('s1'), '')

    def test_echo_regions_follow_the_8_kb_window(self):
        self.log(b'.' * 9000)
        self.hub.remember_input('s1', 'Please run /login\r')
        self.log(b'> Please run /login\r\n')
        self.assertEqual(self.hub.problem('s1'), '', 'offsets are positions in the whole log')
        self.hub.remember_input('s1', 'next\r')
        self.log('next\r\nNot logged in \u00b7 Please run /login\r\n'.encode())
        self.assertEqual(self.hub.problem('s1'), SIGN_IN)

    def test_sign_in_sessions_do_not_keep_typed_input(self):
        # A sign-in prompt may take an API key; nothing typed there is kept.
        self.hub.login_sessions.add('s1')
        self.hub.remember_input('s1', 'sk-fixture-key\r')
        self.assertEqual(self.lines(), [])
        self.assertNotIn('s1', self.hub.typing)

    def test_an_ended_session_keeps_only_its_final_code(self):
        self.hub.remember_input('s1', 'Please run /login\r')
        self.log(b'> Please run /login\r\n')
        self.hub.remember_input('s1', 'go\r')
        self.log(b'API Error: 401 \xc2\xb7 Please run /login\r\n')
        self.hub.remember_input('s1', 'half typed')
        self.hub.session_ended('s1', 'claude')
        self.hub.live.pop('s1')
        self.assertEqual(self.hub.problem('s1'), SIGN_IN, 'the code at the end is kept')
        self.assertNotIn('s1', self.hub.typed, 'typed lines are freed when the session ends')
        self.assertNotIn('s1', self.hub.typing)
        self.log(b'Signed in.\r\n' + b'.' * 8192)
        self.assertEqual(self.hub.problem('s1'), SIGN_IN, 'an ended session is not read again')

    def test_collecting_an_ended_session_frees_its_typed_lines(self):
        self.hub.remember_input('s1', 'hello\r')
        self.log('API Error: 401 \u00b7 Please run /login\r\n'.encode())
        worker = SimpleNamespace(stdin=io.BytesIO(), stdout=io.BytesIO(b'{"exit": 1}\n'), poll=lambda: None, wait=lambda: 1)
        self.hub.live['s1'] = worker
        self.hub.collect('s1', worker)
        self.assertNotIn('s1', self.hub.live)
        self.assertNotIn('s1', self.hub.typed)
        self.assertEqual(self.hub.problem('s1'), SIGN_IN)

    def test_sessions_not_started_by_this_host_report_nothing(self):
        # After a restart, typed lines and sign-in sessions are unknown: guess nothing.
        self.hub.live.pop('s1')
        self.log(b'Please run /login\r\n')
        self.assertEqual(self.hub.problem('s1'), '')

    def test_input_for_a_session_that_is_not_running_is_not_kept(self):
        for sid in ('nope', '../s1', 's2'):
            self.hub.remember_input(sid, 'Please run /login\r')
        self.assertEqual(set(self.hub.typed), set())
        self.assertEqual(set(self.hub.typing), set())


# "Needs you": only prompt text verified in each agent's pinned source (agents.ATTENTION_PATTERNS).
# (agent, text, a real line that must match, a near miss that must not).
ATTENTION_CASES = [
    ('codex', 'Would you like to run the following command?', '  Would you like to run the following command?', 'Would you like to run the tests next'),
    ('codex', 'Would you like to grant these permissions?', 'Would you like to grant these permissions?', 'Would you like to grant access'),
    ('codex', 'Would you like to make the following edits?', 'Would you like to make the following edits?', 'Would you like to make edits'),
    ('gemini', 'Apply this change?', '│ Apply this change?', 'Apply this change later'),
    ('gemini', 'Allow execution of', "Allow execution of: 'git status'?", 'Allowed execution of git'),
    ('gemini', 'Do you want to proceed?', 'Do you want to proceed?', 'Do you want to proceed later'),
    ('opencode', 'Permission required', '△ Permission required', 'No permission required'),
]


class AttentionPatternTests(unittest.TestCase):
    def test_each_verified_prompt_matches_and_near_misses_do_not(self):
        for agent, _, line, miss in ATTENTION_CASES:
            self.assertTrue(agents.needs_you(agent, (line + '\r\n').encode()), line)
            self.assertFalse(agents.needs_you(agent, (miss + '\r\n').encode()), miss)

    def test_every_pattern_has_a_case(self):
        declared = {(agent, text) for agent, texts in agents.ATTENTION_PATTERNS.items() for text in texts}
        self.assertEqual(declared, {(agent, text) for agent, text, _, _ in ATTENTION_CASES})

    def test_agents_without_verified_text_never_match(self):
        # Claude Code and Kiro prompt text is not in any public source; Pi has no built-in prompts.
        everything = ''.join(line + '\r\n' for _, _, line, _ in ATTENTION_CASES).encode()
        for agent in ('claude', 'kiro', 'pi', 'unknown'):
            self.assertFalse(agents.needs_you(agent, everything), agent)

    def test_colour_codes_are_ignored(self):
        self.assertTrue(agents.needs_you('codex', b'\x1b[1mWould you like to \x1b[33mrun the following command?\x1b[0m'))

    def test_only_a_prompt_after_the_last_input_counts(self):
        prompt = b'Apply this change?\r\n'
        answered = prompt + b'y\r\nApplied.\r\n'
        self.assertTrue(agents.needs_you('gemini', answered, since=0))
        self.assertFalse(agents.needs_you('gemini', answered, since=len(prompt)), 'answered: the prompt came before the input')
        self.assertTrue(agents.needs_you('gemini', answered + prompt, since=len(prompt)), 'a new prompt after it')
        # Offsets are positions in the whole log; the transcript is its tail from `start`.
        self.assertFalse(agents.needs_you('gemini', prompt, start=1000, since=1000 + len(prompt)))
        self.assertTrue(agents.needs_you('gemini', prompt, start=1000, since=1000))

    def test_only_the_last_8_kb(self):
        self.assertFalse(agents.needs_you('opencode', b'Permission required\r\n' + b'.' * 8192))


class HubAttentionTests(HubFixture):
    def setUp(self):
        super().setUp()
        self.hub.execute("UPDATE sessions SET agent='codex' WHERE id='s1'")

    def test_attention_follows_the_session_log_and_input(self):
        self.assertFalse(self.hub.attention('s1'))
        self.log(b'Would you like to run the following command?\r\n')
        self.assertTrue(self.hub.attention('s1'))
        self.hub.remember_input('s1', 'y')  # answering: anything typed after the prompt
        self.assertFalse(self.hub.attention('s1'))
        self.log(b'Ran it.\r\nWould you like to make the following edits?\r\n')
        self.assertTrue(self.hub.attention('s1'), 'the next question')

    def test_only_running_sessions_and_never_sign_in_sessions(self):
        self.log(b'Would you like to run the following command?\r\n')
        self.hub.login_sessions.add('s1')
        self.assertFalse(self.hub.attention('s1'))
        self.hub.login_sessions.discard('s1')
        self.hub.live.pop('s1')
        self.assertFalse(self.hub.attention('s1'), 'an ended session needs nothing')

    def test_the_last_input_position_is_memory_only(self):
        self.hub.remember_input('s1', 'secret-ish answer\r')
        self.assertIn('s1', self.hub.last_input)
        self.hub.session_ended('s1', 'codex')
        self.assertNotIn('s1', self.hub.last_input)


if __name__ == '__main__':
    unittest.main()
