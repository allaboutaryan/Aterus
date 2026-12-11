"""Known agent problems recognised in the agent's own terminal output. Fixtures only: no agent runs."""
import collections
import json
import os
import stat
from unittest.mock import patch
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
    # codex-rs/rollout/src/writer_lock.rs: a second Codex opening the same thread is refused.
    ('codex', 'NATIVE_SESSION_BUSY', ('already has an active writer',),
     'Error: thread 0199a213-81c0-7800-8aa1-bbab2a035a53 already has an active writer',
     'The writer is already active'),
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
        declared = {(agent, text) for agent, prompts in agents.ATTENTION_PATTERNS.items() for _, text in prompts}
        self.assertEqual(declared, {(agent, text) for agent, text, _, _ in ATTENTION_CASES})

    def test_every_prompt_has_its_own_id(self):
        ids = [name for prompts in agents.ATTENTION_PATTERNS.values() for name, _ in prompts]
        self.assertEqual(len(ids), len(set(ids)), 'one id per verified prompt')
        for name in ids:
            self.assertRegex(name, r'^[a-z]+-[a-z]+$', 'a fixed id, never text from the output')

    def test_the_id_says_which_question_was_asked(self):
        # The phone offers an agent's own choices only for a question it can name.
        self.assertEqual(agents.question_prompt('codex', b'Would you like to run the following command?\r\n'),
                         'codex-command')
        self.assertEqual(agents.question_prompt('codex', b'Would you like to grant these permissions?\r\n'),
                         'codex-permissions')
        self.assertEqual(agents.question_prompt('codex', b'Would you like to make the following edits?\r\n'),
                         'codex-edits')
        self.assertEqual(agents.question_prompt('gemini', b'Apply this change?\r\n'), 'gemini-change')
        self.assertEqual(agents.question_prompt('codex', b'All done.\r\n'), '')
        self.assertEqual(agents.question_prompt('claude', b'Would you like to run the following command?\r\n'), '',
                         'an agent with no verified wording is never named')
        answered = b'Would you like to run the following command?\r\ny\r\nDone.\r\n'
        self.assertEqual(agents.question_prompt('codex', answered, since=len(answered)), '',
                         'a question asked before the last input is answered')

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

    def test_the_question_id_names_the_prompt_and_follows_the_last_input(self):
        # The phone offers an agent's own choices, so it needs to know which question was asked.
        self.assertEqual(self.hub.question('s1'), '')
        self.log(b'$ rm -rf build/old\r\nWould you like to run the following command?\r\n')
        self.assertEqual(self.hub.question('s1'), 'codex-command')
        self.hub.remember_input('s1', 'y')
        self.assertEqual(self.hub.question('s1'), '', 'answered')
        self.log(b'Ran it.\r\nWould you like to make the following edits?\r\n')
        self.assertEqual(self.hub.question('s1'), 'codex-edits', 'the next question, by its own id')
        self.hub.live.pop('s1')
        self.assertEqual(self.hub.question('s1'), '', 'an ended session waits on nothing')

    def test_an_announced_question_is_named_signal_only(self):
        # Codex can announce a question without Aterus reading the wording: the phone is told
        # that one is open, and nothing about its choices.
        self.hub.signal_sessions['s1'] = {'agent': 'codex', 'events': None, 'offset': 0, 'carry': b'', 'files': []}
        self.hub.signal_output('s1', b'\x1b]9;Approval requested: deploy\x07')
        self.assertEqual(self.hub.question('s1'), 'signal')
        self.assertTrue(self.hub.attention('s1'), 'it is still waiting for an answer')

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


# Question signals: escape sequences the agent sends on purpose when Aterus asks it to, per run.
class SignalScanTests(unittest.TestCase):
    def test_codex_osc9_questions_with_bel_or_st(self):
        for payload in (b'Approval requested: npm test', b'Codex wants to edit app.py', b'Question: which one?',
                        b'Plan mode prompt: Next', b'Approval requested by github'):
            for end in (b'\x07', b'\x1b\\'):
                self.assertEqual(agents.scan_signals('codex', b'x\x1b]9;' + payload + end + b'y')[0], ['question'], payload)

    def test_progress_and_unrelated_sequences_are_not_questions(self):
        self.assertEqual(agents.scan_signals('codex', b'\x1b]9;4;1;50\x07')[0], [], 'OSC 9;4 is a progress bar')
        self.assertEqual(agents.scan_signals('codex', b'\x1b]0;title\x07\x07')[0], [], 'a title or a bare bell is not a signal')
        self.assertEqual(agents.scan_signals('claude', b'\x1b]9;Approval requested: x\x07')[0], [], 'only agents with signals')

    def test_gemini_attention_but_not_session_complete(self):
        ask = b'\x1b]9;Gemini CLI needs your attention | Action required | Open Gemini CLI to continue.\x07'
        done = b'\x1b]9;Gemini CLI session complete | Run finished | The session finished successfully.\x07'
        self.assertEqual(agents.scan_signals('gemini', ask)[0], ['question'])
        self.assertEqual(agents.scan_signals('gemini', done)[0], [])
        self.assertEqual(agents.scan_signals('gemini', b'\x1b]777;notify;Gemini CLI needs your attention;Open\x07')[0], ['question'])
        # Inside tmux the sequence is wrapped and its escapes doubled.
        self.assertEqual(agents.scan_signals('gemini', b'\x1bPtmux;\x1b\x1b]9;Gemini CLI needs your attention\x07\x1b\\')[0], ['question'])

    def test_a_sequence_split_across_chunks_is_found_once(self):
        whole = b'out\x1b]9;Approval requested: ls\x07more'
        found, carry = agents.scan_signals('codex', whole[:12])
        self.assertEqual(found, [])
        found, carry = agents.scan_signals('codex', whole[12:], carry)
        self.assertEqual(found, ['question'])
        self.assertEqual(agents.scan_signals('codex', b'', carry)[0], [], 'not counted twice')
        self.assertLessEqual(len(agents.scan_signals('codex', b'\x1b]9;' + b'a' * 5000)[1]), agents.SIGNAL_CARRY)

    def test_a_sequence_fed_one_byte_at_a_time_is_found_once(self):
        for agent, whole in (('codex', b'a\x1b]9;Approval requested: ls\x07b'),
                             ('codex', b'a\x1b]9;Question: which?\x1b\\b'),
                             ('gemini', b'\x1b]777;notify;Gemini CLI needs your attention;Open\x07'),
                             ('gemini', b'\x1b\x1b]9;Gemini CLI needs your attention\x07')):
            found, carry = [], b''
            for index in range(len(whole)):
                more, carry = agents.scan_signals(agent, whole[index:index + 1], carry)
                found += more
            self.assertEqual(found, ['question'], whole)

    def test_hostile_output_cannot_make_the_scan_slow(self):
        for data in (b'\x1b' * 65536, b'\x1b]9;' + b'\x1b' * 65536, (b'\x1b]' + b'\x1b' * 100) * 600):
            began = time.monotonic()
            found, carry = agents.scan_signals('codex', data)
            self.assertLess(time.monotonic() - began, 0.25)
            self.assertEqual(found, [])
            self.assertLessEqual(len(carry), agents.SIGNAL_CARRY)

    def test_hook_lines_are_read_strictly(self):
        self.assertEqual(agents.signal_events(b'permission\nquestion\n'), ['question', 'question'])
        self.assertEqual(agents.signal_events(b'rm -rf /\npermission now\n\x00\nPERMISSION\n'), [])
        self.assertEqual(agents.signal_events(b'permis'), [], 'a half-written line waits')


class SignalLaunchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.dir = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def launch(self, agent, help_text):
        with patch('agents.help_text', return_value=help_text):
            return agents.signal_launch(agent, ['/bin/' + agent, 'resume', 'abc'], self.dir / 's.events', self.dir, 's')

    def test_codex_gets_question_notifications_for_this_run_only(self):
        argv, env, files = self.launch('codex', 'Options:\n  -c, --config <key=value>')
        self.assertEqual(argv[:7], ['/bin/codex', '-c', 'tui.notifications=["approval-requested","async-question","plan-mode-prompt"]',
                                    '-c', 'tui.notification_method="osc9"', '-c', 'tui.notification_condition="always"'])
        self.assertEqual(argv[7:], ['resume', 'abc'], 'the subcommand stays after the global flags')
        self.assertNotIn('agent-turn-complete', ' '.join(argv), 'a finished turn is not a question')
        self.assertEqual((env, files), ({}, []))

    def test_gemini_gets_a_defaults_file_never_a_user_settings_edit(self):
        with patch.dict('os.environ', {}, clear=False):
            os.environ.pop('GEMINI_CLI_SYSTEM_DEFAULTS_PATH', None)
            argv, env, files = self.launch('gemini', 'Usage: gemini')
        self.assertEqual(argv, ['/bin/gemini', 'resume', 'abc'])
        path = Path(env['GEMINI_CLI_SYSTEM_DEFAULTS_PATH'])
        self.assertEqual(files, [path])
        self.assertEqual(path.parent, self.dir)
        self.assertEqual(json.loads(path.read_text()), {'general': {'enableNotifications': True, 'notificationMethod': 'osc9'}})
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)

    def test_gemini_defaults_already_chosen_by_the_user_are_kept(self):
        with patch.dict('os.environ', {'GEMINI_CLI_SYSTEM_DEFAULTS_PATH': '/etc/mine.json'}):
            self.assertEqual(self.launch('gemini', ''), (['/bin/gemini', 'resume', 'abc'], {}, []))

    def test_claude_hooks_append_a_fixed_word_to_the_session_file(self):
        argv, env, files = self.launch('claude', 'Options:\n  --settings <file-or-json>')
        self.assertEqual(argv[1], '--settings')
        settings = Path(argv[2])
        self.assertEqual(files, [settings])
        self.assertEqual(stat.S_IMODE(settings.stat().st_mode), 0o600)
        hooks = json.loads(settings.read_text())['hooks']
        self.assertEqual(set(hooks), {'PermissionRequest', 'PreToolUse'})
        self.assertEqual(hooks['PreToolUse'][0]['matcher'], 'AskUserQuestion')
        commands = [hook['command'] for group in hooks.values() for entry in group for hook in entry['hooks']]
        self.assertEqual(set(commands), {"printf 'permission\\n' >> \"$ATERUS_SIGNAL_FILE\"", "printf 'question\\n' >> \"$ATERUS_SIGNAL_FILE\""})
        self.assertEqual(env, {'ATERUS_SIGNAL_FILE': str(self.dir / 's.events')})

    def test_without_the_flag_in_help_nothing_is_added(self):
        for agent in ('codex', 'claude'):
            self.assertEqual(self.launch(agent, 'Usage: nothing here'), (['/bin/' + agent, 'resume', 'abc'], {}, []))
        self.assertEqual(self.launch('kiro', '--settings -c'), (['/bin/kiro', 'resume', 'abc'], {}, []), 'no signal for others')


class HubSignalTests(HubFixture):
    def setUp(self):
        super().setUp()
        self.hub.execute("UPDATE sessions SET agent='codex' WHERE id='s1'")

    def test_switches_are_per_agent_and_off_by_default(self):
        self.assertEqual(self.hub.agent_signals(), {'codex': False, 'gemini': False, 'claude': False})
        self.hub.set_agent_signal('codex', True)
        self.assertEqual(self.hub.agent_signals()['codex'], True)
        with self.assertRaises(ValueError):
            self.hub.set_agent_signal('kiro', True)
        self.hub.set_agent_signal('codex', False)
        self.assertEqual(self.hub.agent_signals()['codex'], False)

    def test_launch_extras_only_when_switched_on(self):
        with patch('agents.help_text', return_value='-c, --config'):
            self.assertEqual(self.hub.signal_launch('s2', 'codex', ['/bin/codex']), (['/bin/codex'], {}))
            self.hub.set_agent_signal('codex', True)
            argv, env = self.hub.signal_launch('s2', 'codex', ['/bin/codex'])
        self.assertIn('tui.notification_condition="always"', argv)
        events = self.hub.data / 'signals' / 's2.events'
        self.assertTrue(events.exists())
        self.assertEqual(stat.S_IMODE(events.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(events.parent.stat().st_mode), 0o700)
        self.hub.session_ended('s2', 'codex')
        self.assertFalse(events.exists(), 'removed when the session ends')

    def test_one_episode_per_question_until_input(self):
        self.hub.signal_sessions['s1'] = {'agent': 'codex', 'events': None, 'offset': 0, 'carry': b'', 'files': []}
        self.assertEqual(self.hub.attention_state('s1'), None)
        self.hub.signal_output('s1', b'\x1b]9;Approval requested: ls\x07')
        first = self.hub.attention_state('s1')
        self.assertEqual(first['kind'], 'question')
        self.hub.signal_output('s1', b'\x1b]9;Approval requested: ls\x07')
        self.assertEqual(self.hub.attention_state('s1'), first, 'a repeat is the same episode')
        self.assertTrue(self.hub.attention('s1'))
        self.hub.remember_input('s1', 'y')
        self.assertIsNone(self.hub.attention_state('s1'))
        self.assertFalse(self.hub.attention('s1'))
        self.hub.signal_output('s1', b'\x1b]9;Question: next?\x07')
        self.assertEqual(self.hub.attention_state('s1')['episode'], first['episode'] + 1)

    def test_hook_file_lines_raise_attention(self):
        events = self.hub.data / 'signals'
        events.mkdir(mode=0o700)
        path = events / 's1.events'
        path.write_bytes(b'')
        self.hub.execute("UPDATE sessions SET agent='claude' WHERE id='s1'")
        self.hub.signal_sessions['s1'] = {'agent': 'claude', 'events': path, 'offset': 0, 'carry': b'', 'files': []}
        self.assertFalse(self.hub.attention('s1'))
        path.write_bytes(b'garbage\n')
        self.assertFalse(self.hub.attention('s1'))
        with open(path, 'ab') as stream:
            stream.write(b'permission\n')
        self.assertTrue(self.hub.attention('s1'))
        self.hub.remember_input('s1', '1')
        self.assertFalse(self.hub.attention('s1'), 'an old line is not read again')
        with open(path, 'ab') as stream:
            stream.write(b'x' * 100000)
        self.assertFalse(self.hub.attention('s1'))
        self.assertEqual(self.hub.signal_sessions['s1']['offset'], path.stat().st_size, 'a line too long to be a signal is skipped')

    def test_a_hook_line_written_before_the_answer_is_not_a_new_question(self):
        folder = self.hub.data / 'signals'
        folder.mkdir(mode=0o700)
        path = folder / 's1.events'
        path.write_bytes(b'permission\n')  # written by the hook, not yet read by a poll
        self.hub.signal_sessions['s1'] = {'agent': 'claude', 'events': path, 'offset': 0, 'carry': b'', 'files': []}
        self.hub.remember_input('s1', '1')  # answered before the next poll
        self.assertIsNone(self.hub.attention_state('s1'))

    def test_a_question_after_the_session_ended_is_not_kept(self):
        self.hub.signal_sessions['s1'] = {'agent': 'codex', 'events': None, 'offset': 0, 'carry': b'', 'files': []}
        self.hub._drop_signals('s1')  # the session ended between reading a signal and raising it
        self.hub._raise_question('s1', 'question')
        self.assertNotIn('s1', self.hub.asking)
        self.assertNotIn('s1', self.hub.episodes)

    def test_signal_environment_comes_only_from_the_host(self):
        # A request body cannot name environment variables: the worker gets only host-made
        # values, and both point inside Aterus's own data folder.
        self.hub.set_agent_signal('claude', True)
        written = []

        class Worker:
            def __init__(self, *args, **kwargs):
                self.stdin = SimpleNamespace(write=lambda data: written.append(data), flush=lambda: None)
                self.stdout = io.BytesIO()

            def poll(self):
                return None

        hostile = {'agent': 'claude', 'cwd': str(Path(self.temp.name) / 'workspace'),
                   'environment': {'ATERUS_SIGNAL_FILE': '/etc/passwd', 'LD_PRELOAD': '/tmp/x.so'},
                   'ATERUS_SIGNAL_FILE': '/etc/passwd'}
        with patch('hub.agent_command', return_value=['/bin/claude']), \
                patch('agents.help_text', return_value='--settings <file-or-json>'), \
                patch('subprocess.Popen', Worker), patch('threading.Thread'):
            session = self.hub.start(hostile)
        config = json.loads(written[0])
        signals = (self.hub.data / 'signals').resolve()
        self.assertEqual(set(config['environment']), {'ATERUS_SIGNAL_FILE'})
        events = Path(config['environment']['ATERUS_SIGNAL_FILE'])
        self.assertEqual(events.parent.resolve(), signals)
        settings = Path(config['argv'][config['argv'].index('--settings') + 1])
        self.assertEqual(settings.parent.resolve(), signals)
        for path in (events, settings):
            self.assertEqual(stat.S_IMODE(path.lstat().st_mode), 0o600)
            self.assertFalse(path.is_symlink())
        self.hub.live.pop(session['id'], None)
        self.hub.session_ended(session['id'], 'claude')
        self.assertFalse(events.exists(), 'removed when the session ends')
        self.assertFalse(settings.exists())

    def test_gemini_defaults_path_points_inside_the_data_folder(self):
        self.hub.set_agent_signal('gemini', True)
        with patch.dict('os.environ', {}, clear=False):
            os.environ.pop('GEMINI_CLI_SYSTEM_DEFAULTS_PATH', None)
            self.hub.live['g1'] = object()
            argv, env = self.hub.signal_launch('g1', 'gemini', ['/bin/gemini'])
        path = Path(env['GEMINI_CLI_SYSTEM_DEFAULTS_PATH'])
        self.assertEqual(path.parent.resolve(), (self.hub.data / 'signals').resolve())
        self.assertEqual(stat.S_IMODE(path.lstat().st_mode), 0o600)
        self.hub.live.pop('g1')
        self.hub.session_ended('g1', 'gemini')
        self.assertFalse(path.exists())

    def test_a_symlinked_signal_folder_or_file_is_never_followed(self):
        self.hub.set_agent_signal('claude', True)
        outside = Path(self.temp.name) / 'outside'
        outside.mkdir()
        os.chmod(outside, 0o755)
        (self.hub.data / 'signals').symlink_to(outside, target_is_directory=True)
        with patch('agents.help_text', return_value='--settings x'):
            self.assertEqual(self.hub.signal_launch('s9', 'claude', ['/bin/claude']), (['/bin/claude'], {}),
                             'no signals rather than files through a link')
        self.assertEqual(list(outside.iterdir()), [])
        self.assertEqual(stat.S_IMODE(outside.stat().st_mode), 0o755, 'the link target is not chmodded')
        (self.hub.data / 'signals').unlink()
        folder = self.hub._signal_folder()
        target = Path(self.temp.name) / 'target.events'
        target.write_text('')
        (folder / 's8.events').symlink_to(target)
        with self.assertRaises(OSError):
            agents._private_file(folder / 's8.events', '')
        with patch('agents.help_text', return_value='--settings x'):
            self.assertEqual(self.hub.signal_launch('s8', 'claude', ['/bin/claude']), (['/bin/claude'], {}))
        self.assertEqual(target.read_text(), '', 'nothing written through a planted link')

    def test_leftover_signal_files_are_removed_at_start(self):
        folder = self.hub.data / 'signals'
        folder.mkdir(mode=0o700)
        (folder / 'old.events').write_text('permission\n')
        (folder / 'old-gemini.json').write_text('{}')
        self.hub.live.pop('s1')
        self.hub.close()
        self.hub = aterus.Hub(self.hub.data, Path(self.temp.name) / 'workspace')
        self.hub.live['s1'] = object()
        self.assertEqual(list(folder.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
