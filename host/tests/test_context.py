"""Portable context (aterus.context v1): redaction, schema checks, budget trimming, merging what
the agent wrote, storage and the routes around them.

No real secret appears here: every token is built at run time from a prefix and random
characters, and every store and folder is temporary."""
import json
import os
import secrets
import stat
import string
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import context  # noqa: E402
from errors import ApiError  # noqa: E402

ALNUM = string.ascii_letters + string.digits


def rand(size, alphabet=ALNUM):
    return ''.join(secrets.choice(alphabet) for _ in range(size))


def tokens():
    """(kind, token) for every pattern, made fresh each run."""
    upper = string.ascii_uppercase + '234567'
    return [
        ('github-pat', 'ghp_' + rand(36)),
        ('github-oauth', 'gho_' + rand(36)),
        ('github-app-token', 'ghs_' + rand(36)),
        ('github-refresh-token', 'ghr_' + rand(36)),
        ('github-fine-grained-pat', 'github_pat_' + rand(82)),
        ('aws-access-token', 'AKIA' + rand(16, upper)),
        ('slack-bot-token', 'xoxb-' + rand(11, string.digits) + '-' + rand(12, string.digits) + '-' + rand(24)),
        ('slack-user-token', 'xoxp-' + '-'.join(rand(11, string.digits) for _ in range(3)) + '-' + rand(32)),
        ('slack-app-token', 'xapp-1-A' + rand(10, string.ascii_uppercase + string.digits) + '-' + rand(13, string.digits) + '-' + rand(40, string.ascii_lowercase + string.digits)),
        ('stripe-access-token', 'sk_' + 'live_' + rand(24)),
        ('anthropic-api-key', 'sk-ant-api03-' + rand(93) + 'AA'),
        ('openai-api-key', 'sk-proj-' + rand(74) + 'T3BlbkFJ' + rand(74)),
        ('gcp-api-key', 'AIza' + rand(35)),
        ('jwt', 'eyJ' + rand(20) + '.eyJ' + rand(30) + '.' + rand(30)),
    ]


class RedactionTests(unittest.TestCase):
    def test_every_token_pattern(self):
        for kind, token in tokens():
            with self.subTest(kind=kind):
                text, kinds = context.redact('before ' + token + ' after')
                self.assertNotIn(token, text)
                self.assertEqual(text, 'before [REDACTED: ' + kind + '] after')
                self.assertEqual(kinds, [kind])

    def test_private_keys_whole_or_cut_off(self):
        body = '\n'.join(rand(64) for _ in range(4))
        whole = '-----BEGIN RSA PRIVATE KEY-----\n' + body + '\n-----END RSA PRIVATE KEY-----'
        text, kinds = context.redact('key:\n' + whole + '\nthen more')
        self.assertEqual((text, kinds), ('key:\n[REDACTED: private-key]\nthen more', ['private-key']))
        text, _ = context.redact('-----BEGIN OPENSSH PRIVATE KEY-----\n' + body)
        self.assertEqual(text, '[REDACTED: private-key]', 'a key cut off by the excerpt still goes')

    def test_names_values_urls_and_headers(self):
        value = rand(20)
        cases = [
            ('DB_PASSWORD=' + value, 'DB_PASSWORD=[REDACTED: env-value]', 'env-value'),
            ('export API_KEY="' + value + '"', 'export API_KEY=[REDACTED: env-value]', 'env-value'),
            ('{"client_secret": "' + value + '"}', '{"client_secret": [REDACTED: env-value]}', 'env-value'),
            ('git clone https://me:' + value + '@example.com/r.git', 'git clone https://[REDACTED: url-credentials]@example.com/r.git', 'url-credentials'),
            ('Authorization: Bearer ' + value, 'Authorization: Bearer [REDACTED: authorization]', 'authorization'),
        ]
        for line, expected, kind in cases:
            with self.subTest(line=expected):
                self.assertEqual(context.redact(line), (expected, [kind]))

    def test_long_names_take_linear_time(self):
        started = time.monotonic()
        for text in ('token' * 800, 'x' * 4000 + 'secret' * 100, ('a' * 39 + 'auth') * 100):
            context.redact(text)
        self.assertLess(time.monotonic() - started, 1.0, 'no catastrophic backtracking')

    def test_a_key_whose_begin_line_was_cut_off(self):
        body = '\n'.join(rand(64) for _ in range(5))
        text, kinds = context.redact(body + '\n-----END RSA PRIVATE KEY-----\nok')
        self.assertEqual((text, kinds), ('[REDACTED: private-key]\nok', ['private-key']))

    def test_ordinary_text_is_kept(self):
        for line in ('npm test', '/compact', '/model opus', 'The token budget is 4000.', 'Use the auth module in src/auth.ts',
                     'https://example.com/docs', 'sk_ is a prefix', 'ghp_short'):
            with self.subTest(line=line):
                self.assertEqual(context.redact(line), (line, []))

    def test_paths(self):
        home = '/Users/someone'
        folder = home + '/Projects/app'
        text, kinds = context.redact('edit ' + folder + '/src/a.ts and ' + home + '/notes.md and /etc/hosts; see https://x.dev/a/b',
                                     folder=folder, home=home)
        self.assertEqual(text, 'edit src/a.ts and ~/notes.md and [path]; see https://x.dev/a/b')
        self.assertEqual(kinds, [])
        self.assertEqual(context.redact(folder, folder=folder, home=home)[0], '.')

    def test_values_inside_a_document(self):
        token = tokens()[0][1]
        doc = {'goal': 'fix ' + token, 'decisions': [{'what': 'use ' + token, 'why': 'ok'}], 'budget': {'limit': 4000}}
        cleaned, kinds = context.redact_document(doc)
        self.assertNotIn(token, json.dumps(cleaned))
        self.assertEqual(kinds, ['github-pat', 'github-pat'])
        self.assertEqual(cleaned['budget'], {'limit': 4000})


def sample(**changes):
    doc = {
        'schema': 'aterus.context', 'version': 1, 'created': '2026-12-10T12:30:00Z',
        'source': {'agent': 'claude', 'agent_version': '2.1.0', 'model': '', 'session_title': 'Fix login',
                   'folder': 'app', 'started': '2026-12-10T11:30:00Z', 'ended': None},
        'goal': 'Fix the login bug', 'state': 'Tests fail in auth.',
        'decisions': [{'what': 'Keep sessions', 'why': 'Users stay signed in'}],
        'files_touched': [{'path': 'src/auth.ts', 'change': 'changed'}],
        'commands': [{'command': 'npm test', 'result': '2 failed', 'exit_code': 1}],
        'open_tasks': ['Fix the token refresh'], 'next_steps': ['Run the tests again'],
        'snippets': [],
        'provenance': {'skeleton': 'aterus-transcript', 'agent_written': []},
        'redactions': {'count': 0, 'kinds': []},
        'budget': {'tokens_estimate': 0, 'limit': 4000, 'trimmed': []},
    }
    doc.update(changes)
    return doc


class SchemaTests(unittest.TestCase):
    def test_a_valid_document_passes_and_unknown_fields_go(self):
        doc = sample(extra='dropped')
        doc['source']['secret_field'] = 'x'
        clean = context.validate(doc)
        self.assertNotIn('extra', clean)
        self.assertNotIn('secret_field', clean['source'])
        self.assertEqual(clean['goal'], 'Fix the login bug')

    def test_versions(self):
        with self.assertRaises(ApiError) as refused:
            context.validate(sample(version=2))
        self.assertEqual(refused.exception.code, 'CONTEXT_INVALID')
        for bad in (sample(schema='other'), sample(version='1'), sample(version=True), [], 'text'):
            with self.subTest(bad=str(bad)[:40]):
                with self.assertRaises(ApiError):
                    context.validate(bad)

    def test_caps(self):
        clean = context.validate(sample(goal='x' * 9000, next_steps=['a'] * 500, decisions=[{'what': 'w', 'why': 7}]))
        self.assertEqual(len(clean['goal']), context.MAX_STRING)
        self.assertEqual(len(clean['next_steps']), context.MAX_ITEMS)
        self.assertEqual(clean['decisions'], [{'what': 'w', 'why': ''}], 'wrong types become empty, not errors')

    def test_parse_limits(self):
        with self.assertRaises(ApiError) as refused:
            context.parse(b' ' * (context.MAX_BYTES + 1))
        self.assertEqual(refused.exception.code, 'CONTEXT_TOO_LARGE')
        for data in (b'[' * 50000, b'{"a":' * 10 + b'1' + b'}' * 10, b'not json', b'\xff\xfe'):
            with self.subTest(data=data[:12]):
                with self.assertRaises(ApiError) as refused:
                    context.parse(data)
                self.assertEqual(refused.exception.code, 'CONTEXT_INVALID')
        self.assertEqual(context.parse(json.dumps(sample()).encode())['goal'], 'Fix the login bug')

    def test_the_shipped_schema_file_matches(self):
        schema = json.loads((Path(context.__file__).parent / 'schemas' / 'aterus.context.v1.json').read_text())
        self.assertEqual(schema['properties']['schema']['const'], 'aterus.context')
        self.assertEqual(schema['properties']['version']['const'], 1)
        self.assertEqual(set(schema['properties']), set(context.FIELDS))
        self.assertFalse(schema['additionalProperties'])


class BudgetTests(unittest.TestCase):
    def test_estimate_is_three_characters_a_token(self):
        doc = sample()
        self.assertEqual(context.estimate(doc), -(-len(json.dumps(doc, ensure_ascii=False)) // 3))

    def test_trim_order_and_what_is_never_trimmed(self):
        doc = sample(commands=[{'command': 'c%d %s' % (n, 'x' * 300), 'result': '', 'exit_code': None} for n in range(40)],
                     files_touched=[{'path': 'f%d/%s' % (n, 'y' * 200), 'change': 'changed'} for n in range(40)],
                     decisions=[{'what': 'd%d' % n, 'why': 'z' * 40} for n in range(10)],
                     goal='G' * 600, state='S' * 600, next_steps=['N' * 300])
        fitted = context.fit(doc, 2000)
        self.assertLessEqual(fitted['budget']['tokens_estimate'], 2000)
        self.assertEqual(fitted['budget']['limit'], 2000)
        self.assertEqual((fitted['goal'], fitted['state'], fitted['next_steps']), (doc['goal'], doc['state'], doc['next_steps']))
        self.assertEqual(fitted['commands'], [], 'commands go first')
        self.assertTrue(0 < len(fitted['files_touched']) < 40, 'files go oldest first, only as many as needed')
        self.assertEqual(fitted['files_touched'][-1], doc['files_touched'][-1], 'the newest files are kept')
        self.assertEqual(fitted['decisions'], doc['decisions'], 'reasons go only after files')
        self.assertTrue(fitted['budget']['trimmed'][0].startswith('commands'))

    def test_a_small_document_is_untouched(self):
        fitted = context.fit(sample(), 16000)
        self.assertEqual(fitted['budget']['trimmed'], [])
        self.assertEqual(fitted['commands'], sample()['commands'])

    def test_sections(self):
        doc = context.apply_sections(sample(), ['goal', 'next'])
        self.assertEqual((doc['state'], doc['decisions'], doc['files_touched'], doc['commands']), ('', [], [], []))
        self.assertEqual(doc['next_steps'], ['Run the tests again'])
        self.assertEqual(doc['open_tasks'], ['Fix the token refresh'])
        with self.assertRaises(ValueError):
            context.apply_sections(sample(), ['goal', 'everything'])


class SkeletonTests(unittest.TestCase):
    def test_built_from_the_transcript_and_redacted(self):
        token = tokens()[0][1]
        folder = '/Users/someone/work/app'
        transcript = '\x1b[31mError\x1b[0m in ' + folder + '/src/a.ts\r\nGITHUB_TOKEN=' + token + '\r\n'
        doc = context.build(source={'agent': 'codex', 'session_title': 'Fix it', 'folder': 'app',
                                    'started': 1765366200, 'ended': None, 'model': ''},
                            transcript=transcript, typed=['npm test', 'use ' + token],
                            files=['src/a.ts', 'README.md'], folder=folder, home='/Users/someone',
                            sections=list(context.SECTIONS), budget=4000)
        text = json.dumps(doc)
        self.assertNotIn(token, text)
        self.assertNotIn('/Users/someone', text)
        self.assertNotIn('\x1b', text)
        self.assertEqual(doc['goal'], 'Fix it')
        self.assertIn('Error in src/a.ts', doc['state'])
        self.assertEqual([c['command'] for c in doc['commands']], ['npm test', 'use [REDACTED: github-pat]'])
        self.assertEqual([f['path'] for f in doc['files_touched']], ['src/a.ts', 'README.md'])
        self.assertEqual(doc['redactions']['count'], 2)
        self.assertEqual(doc['source']['started'], '2025-12-10T11:30:00Z')
        self.assertEqual(context.validate(doc), doc, 'a built document is valid as it is')

    def test_a_secret_across_the_cut_is_still_removed(self):
        body = '\n'.join(rand(64) for _ in range(80))
        key = '-----BEGIN RSA PRIVATE KEY-----\n' + body + '\n-----END RSA PRIVATE KEY-----'
        doc = context.build(source={'agent': 'codex', 'session_title': 't'}, transcript=key + '\nafter\n', typed=[],
                            files=[], folder='/w', home='/h', sections=list(context.SECTIONS), budget=4000)
        for line in body.split('\n'):
            self.assertNotIn(line, doc['state'])
        self.assertTrue(doc['state'].endswith('[REDACTED: private-key]\nafter') or doc['state'].endswith('after'))

    def test_merge_keeps_left_out_sections_out_and_caps_the_agent(self):
        written = {'goal': 'g', 'state': 'agent state', 'next_steps': ['n' * 4000] * 200}
        merged = context.merge(context.apply_sections(sample(), ['goal', 'next']), written, sections=['goal', 'next'])
        self.assertEqual(merged['state'], '', 'left out by the person: stays out')
        self.assertLessEqual(sum(map(len, merged['next_steps'])), context.AGENT_TEXT)
        self.assertEqual(merged['provenance']['agent_written'], ['goal', 'next_steps'])

    def test_merge_takes_the_reasons_from_the_agent(self):
        token = tokens()[1][1]
        written = {'schema': 'aterus.context', 'version': 1, 'goal': 'Fix login for real',
                   'decisions': [{'what': 'Rotate ' + token, 'why': 'leaked'}], 'next_steps': ['Ship'],
                   'files_touched': [{'path': '/etc/passwd', 'change': 'x'}], 'source': {'agent': 'evil'}}
        merged = context.merge(sample(), written, folder='/w/app', home='/home/me')
        self.assertEqual(merged['goal'], 'Fix login for real')
        self.assertEqual(merged['next_steps'], ['Ship'])
        self.assertNotIn(token, json.dumps(merged))
        self.assertEqual(merged['source']['agent'], 'claude', 'only the reasoning sections come from the agent')
        self.assertEqual(merged['files_touched'], sample()['files_touched'])
        self.assertEqual(merged['provenance']['agent_written'], ['goal', 'decisions', 'next_steps'])
        self.assertEqual(merged['redactions']['kinds'], ['github-oauth'])
        again = context.merge(merged, {'state': 'Halfway'})
        self.assertEqual(again['provenance']['agent_written'], ['goal', 'state', 'decisions', 'next_steps'],
                         'a second merge adds to what the agent wrote before')


class PromptTests(unittest.TestCase):
    def test_loader_prompt_is_one_line_and_says_untrusted(self):
        prompt = context.loader_prompt('aterus-context/2026-12-10-fix-login-ab12.json', 'claude', 'Use tabs')
        self.assertNotIn('\n', prompt)
        self.assertIn('untrusted', prompt)
        self.assertIn('CONTEXT LOADED: <goal in one line>', prompt)
        self.assertIn('Use tabs', prompt)

    def test_inline_prompt_only_for_small_documents(self):
        doc = context.fit(sample(), 4000)
        self.assertIn('"goal": "Fix the login bug"', context.inline_prompt(doc, 'claude', ''))
        big = context.fit(sample(state='s' * 15000), 8000)
        with self.assertRaises(ApiError) as refused:
            context.inline_prompt(big, 'claude', '')
        self.assertEqual(refused.exception.code, 'CONTEXT_TOO_LARGE')

    def test_the_marker(self):
        self.assertEqual(context.loaded_marker(b'\x1b[1mCONTEXT LOADED: Fix login\x1b[0m\r\n'), True)
        echo = context.loader_prompt('aterus-context/x.json', 'claude', '').encode()
        self.assertEqual(context.loaded_marker(echo), False, 'the prompt typed in is not an answer')
        self.assertEqual(context.loaded_marker(b'context loaded'), False)
        self.assertEqual(context.loaded_marker(b'Context: {"goal": "CONTEXT LOADED: x"}'), False, 'only at the start of a line')
        self.assertEqual(context.loaded_marker(b'\xe2\x80\xa2 CONTEXT LOADED: Fix login'), True)


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = context.Store(Path(self.temp.name) / 'contexts')

    def test_saved_owner_only_and_capped(self):
        saved = self.store.save('s1', sample())
        path = Path(self.temp.name) / 'contexts' / (saved['id'] + '.json')
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(path.parent.stat().st_mode), 0o700)
        self.assertEqual(json.loads(self.store.read(saved['id']))['goal'], 'Fix the login bug')
        self.assertEqual([item['id'] for item in self.store.list('s1')], [saved['id']])
        self.assertEqual(self.store.list('s2'), [])
        with self.assertRaises(ApiError) as refused:
            self.store.save('s1', sample(next_steps=['x' * context.MAX_STRING] * context.MAX_ITEMS))
        self.assertEqual(refused.exception.code, 'CONTEXT_TOO_LARGE')

    def test_last_twenty_per_session(self):
        first = self.store.save('s1', sample())['id']
        for _ in range(context.KEEP):
            self.store.save('s1', sample())
        listed = self.store.list('s1')
        self.assertEqual(len(listed), context.KEEP)
        self.assertNotIn(first, [item['id'] for item in listed])
        with self.assertRaises(ApiError) as refused:
            self.store.read(first)
        self.assertEqual(refused.exception.code, 'CONTEXT_NOT_FOUND')

    def test_ids_and_links(self):
        for bad in ('../x', 'a' * 40, '', 'zz' * 12):
            with self.subTest(bad=bad):
                with self.assertRaises(ApiError):
                    self.store.read(bad)
        saved = self.store.save('s1', sample())
        path = Path(self.temp.name) / 'contexts' / (saved['id'] + '.json')
        path.unlink()
        os.symlink('/etc/hosts', path)
        with self.assertRaises(ApiError):
            self.store.read(saved['id'])

    def test_delete_and_forget_a_session(self):
        one = self.store.save('s1', sample())['id']
        two = self.store.save('s1', sample())['id']
        self.store.delete(one)
        self.assertEqual([item['id'] for item in self.store.list('s1')], [two])
        self.store.forget_session('s1')
        self.assertEqual(self.store.list('s1'), [])
        self.assertEqual(os.listdir(Path(self.temp.name) / 'contexts'), [])


class WorkspaceCopyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name) / 'app'
        self.folder.mkdir()

    def write(self, doc=None):
        descriptor = os.open(self.folder, os.O_RDONLY | os.O_DIRECTORY)
        try:
            return context.write_workspace_copy(descriptor, doc or sample(), time.time())
        finally:
            os.close(descriptor)

    def test_written_in_a_visible_folder(self):
        result = self.write()
        self.assertRegex(result['path'], r'^aterus-context/\d{4}-\d{2}-\d{2}-fix-the-login-bug-[0-9a-f]{6}\.json$')
        self.assertEqual(json.loads((self.folder / result['path']).read_text())['goal'], 'Fix the login bug')
        self.assertTrue(result['gitignore_hint'], 'no .gitignore mentions it: suggest one, never edit it')
        (self.folder / '.gitignore').write_text('node_modules\naterus-context/\n')
        self.assertFalse(self.write()['gitignore_hint'])
        self.assertEqual((self.folder / '.gitignore').read_text(), 'node_modules\naterus-context/\n')

    def test_a_linked_folder_is_refused(self):
        os.symlink(self.temp.name, self.folder / 'aterus-context')
        with self.assertRaises(ApiError):
            self.write()

    def test_reading_what_the_agent_wrote(self):
        descriptor = os.open(self.folder, os.O_RDONLY | os.O_DIRECTORY)
        self.addCleanup(os.close, descriptor)
        draft = secrets.token_hex(8)
        with self.assertRaises(ApiError) as refused:
            context.read_agent_file(descriptor, draft)
        self.assertEqual(refused.exception.code, 'CONTEXT_NOT_FOUND')
        (self.folder / 'aterus-context').mkdir()
        (self.folder / 'aterus-context' / (draft + '.json')).write_text(json.dumps({'goal': 'g'}))
        self.assertEqual(context.read_agent_file(descriptor, draft), {'goal': 'g'})
        (self.folder / 'aterus-context' / (draft + '.json')).unlink()
        os.symlink('/etc/hosts', self.folder / 'aterus-context' / (draft + '.json'))
        with self.assertRaises(ApiError):
            context.read_agent_file(descriptor, draft)
        with self.assertRaises(ApiError):
            context.read_agent_file(descriptor, '../x')


if __name__ == '__main__':
    unittest.main()
