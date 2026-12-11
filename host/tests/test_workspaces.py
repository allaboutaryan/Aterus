"""Workspaces: which folders the owner lets agents use, and the rules for adding one.

A workspace is a folder the owner chose on the computer. Sessions run inside one, and every
file and folder API is bounded to the session's own workspace. Phones see ids and names only.
"""
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import workspaces
from errors import ApiError


class Folders(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.home = self.root / 'home'
        self.data = self.root / 'data'
        for folder in (self.home / 'Projects' / 'app', self.data, self.root / 'shared'):
            folder.mkdir(parents=True)

    def tearDown(self):
        self.temp.cleanup()

    def check(self, path, **kwargs):
        return workspaces.check_folder(str(path), home=self.home, data=self.data, **kwargs)

    def refused(self, path, code='WORKSPACE_REFUSED', **kwargs):
        with self.assertRaises(ApiError) as caught:
            self.check(path, **kwargs)
        self.assertEqual(caught.exception.code, code, path)
        message = str(caught.exception)
        self.assertNotIn(str(path), message, 'the path is never repeated back')
        self.assertNotIn('/', message)
        return message


class FolderRules(Folders):
    def test_a_project_folder_is_accepted_as_its_real_path(self):
        self.assertEqual(self.check(self.home / 'Projects' / 'app'), self.home / 'Projects' / 'app')
        self.assertEqual(self.check(str(self.home / 'Projects' / 'app') + '/'), self.home / 'Projects' / 'app')
        self.assertEqual(self.check(self.root / 'shared'), self.root / 'shared')

    def test_a_typed_home_shortcut_is_expanded(self):
        old = os.environ.get('HOME')
        os.environ['HOME'] = str(self.home)
        try:
            self.assertEqual(self.check('~/Projects/app'), self.home / 'Projects' / 'app')
        finally:
            if old is None:
                os.environ.pop('HOME')
            else:
                os.environ['HOME'] = old

    def test_the_home_folder_the_root_and_folders_above_home_are_refused(self):
        for path in (self.home, self.root, '/', self.home / '..'):
            with self.subTest(path=path):
                self.assertIn('home folder', self.refused(path))

    def test_system_folders_are_refused_with_everything_inside(self):
        for path in ('/usr', '/usr/local', '/etc', '/bin', '/proc', '/System/Library', '/Library', '/Applications/Mail.app',
                     '/private/etc', '/var/lib', '/opt'):
            with self.subTest(path=path):
                self.assertTrue(workspaces.is_system(Path(path), self.home), path)
        for path in ('/tmp/project', '/private/tmp/project', '/private/var/folders/xy/T/project', '/Volumes/Disk/project',
                     '/srv/code', str(self.home / 'Projects')):
            with self.subTest(path=path):
                self.assertFalse(workspaces.is_system(Path(path), self.home), path)
        for path in ('/tmp', '/private/tmp', '/Volumes', '/Users', '/home', '/var', '/private/var'):
            with self.subTest(path=path):
                self.assertTrue(workspaces.is_system(Path(path), self.home), 'only folders inside it: ' + path)
        self.assertTrue(workspaces.is_system(self.home / 'Library' / 'Mail', self.home))
        self.assertTrue(workspaces.is_system(self.home / 'AppData' / 'Roaming', self.home))
        for path in ('/usr', '/etc'):
            if Path(path).is_dir():
                self.assertIn('System folders', self.refused(path))

    def test_case_and_unicode_variants_are_one_folder_on_mac(self):
        # APFS ignores case and Unicode normalization by default: /USERS is /Users there.
        with patch.object(workspaces.sys, 'platform', 'darwin'):
            self.assertTrue(workspaces.is_system(Path('/SYSTEM/Library'), self.home))
            self.assertTrue(workspaces.is_system(Path('/users'), self.home))
            self.assertTrue(workspaces.is_system(self.home / 'LIBRARY' / 'Mail', self.home))
            self.assertTrue(workspaces._inside(Path('/Users/Me/Caf\u00e9/app'), Path('/users/me/cafe\u0301')))
        with patch.object(workspaces.sys, 'platform', 'linux'):
            if os.name != 'nt':
                self.assertFalse(workspaces._inside(Path('/Users/Me'), Path('/users/me')), 'Linux names are exact')

    def test_hidden_folders_and_folders_inside_them_are_refused(self):
        for name in ('.ssh', '.config/app', 'Projects/.git'):
            folder = self.home / name
            folder.mkdir(parents=True, exist_ok=True)
            with self.subTest(name=name):
                self.assertIn('Hidden folders', self.refused(folder))

    def test_a_link_is_refused_even_to_an_allowed_folder(self):
        link = self.root / 'link'
        link.symlink_to(self.home / 'Projects' / 'app', target_is_directory=True)
        self.assertIn('link', self.refused(link))
        # A link to a refused folder is refused too (the real path is what is checked).
        outside = self.root / 'to-home'
        outside.symlink_to(self.home, target_is_directory=True)
        self.refused(outside)

    def test_the_aterus_data_folder_is_refused_inside_and_above(self):
        (self.data / 'logs').mkdir()
        for path in (self.data, self.data / 'logs', self.root):
            with self.subTest(path=path):
                self.refused(path)
        self.assertIn('Aterus keeps its own data', self.refused(self.data / 'logs'))

    def test_missing_files_and_bad_text_are_refused(self):
        (self.root / 'file.txt').write_text('x')
        self.refused(self.root / 'missing', 'WORKSPACE_MISSING')
        self.refused(self.root / 'file.txt', 'WORKSPACE_MISSING')
        for text in ('', 'relative/path', 'a\x00b', '/' + 'x' * 1100):
            with self.subTest(text=text[:20]):
                with self.assertRaises(ApiError) as caught:
                    self.check(text)
                self.assertEqual(caught.exception.code, 'WORKSPACE_REFUSED')
        with self.assertRaises(ApiError):
            workspaces.check_folder(None, home=self.home, data=self.data)


class Picker(unittest.TestCase):
    def test_mac_uses_the_system_folder_dialog_directly(self):
        calls = []

        def run(argv, timeout):
            calls.append((argv, timeout))
            return 0, '/Users/me/Projects/app/\n'
        self.assertEqual(workspaces.choose_folder('darwin', run, which=lambda name: None), '/Users/me/Projects/app/')
        argv, timeout = calls[0]
        self.assertEqual(argv[0], '/usr/bin/osascript')
        self.assertIn('choose folder', ' '.join(argv))
        self.assertGreater(timeout, 60)

    def test_cancelling_the_dialog_is_not_an_error(self):
        self.assertIsNone(workspaces.choose_folder('darwin', lambda argv, timeout: (1, ''), which=lambda name: None))
        self.assertIsNone(workspaces.choose_folder('darwin', lambda argv, timeout: (0, '\n'), which=lambda name: None))

    def test_linux_uses_zenity_when_installed(self):
        calls = []

        def run(argv, timeout):
            calls.append(argv)
            return 0, '/home/me/app\n'
        found = workspaces.choose_folder('linux', run, which=lambda name: '/usr/bin/zenity' if name == 'zenity' else None)
        self.assertEqual(found, '/home/me/app')
        self.assertEqual(calls[0][:3], ['/usr/bin/zenity', '--file-selection', '--directory'])

    def test_no_dialog_means_typing_the_path(self):
        for platform in ('linux', 'win32'):
            with self.subTest(platform=platform):
                with self.assertRaises(ApiError) as caught:
                    workspaces.choose_folder(platform, lambda argv, timeout: (0, ''), which=lambda name: None)
                self.assertEqual(caught.exception.code, 'PICKER_UNAVAILABLE')

    def test_a_dialog_that_fails_says_so_without_its_output(self):
        with self.assertRaises(ApiError) as caught:
            workspaces.choose_folder('darwin', lambda argv, timeout: (2, 'execution error: /secret/path'), which=lambda name: None)
        self.assertEqual(caught.exception.code, 'PICKER_FAILED')
        self.assertNotIn('secret', str(caught.exception))


class Store(Folders):
    def setUp(self):
        super().setUp()
        self.default = self.home / 'Projects' / 'app'
        self.db = sqlite3.connect(':memory:', check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.store = self.open()

    def tearDown(self):
        self.store.close()
        self.db.close()
        super().tearDown()

    def open(self):
        return workspaces.Workspaces(self.db, self.default, home=self.home, data=self.data)

    def folder(self, name):
        path = self.root / name
        path.mkdir(parents=True, exist_ok=True)
        return path

    def test_the_folder_aterus_started_with_is_always_listed_and_kept(self):
        items = self.store.list()
        self.assertEqual([(item['name'], item['default']) for item in items], [('app', True)])
        with self.assertRaises(ApiError) as caught:
            self.store.remove(items[0]['id'])
        self.assertEqual(caught.exception.code, 'WORKSPACE_DEFAULT')
        self.assertEqual(self.store.default_id, items[0]['id'])

    def test_add_is_idempotent_and_ids_do_not_reveal_the_path(self):
        first = self.store.add(str(self.folder('one')))
        again = self.store.add(str(self.root / 'one') + '/')
        self.assertEqual(first['id'], again['id'])
        self.assertEqual(first['name'], 'one')
        self.assertRegex(first['id'], r'^[A-Za-z0-9_-]{12,32}$')
        self.assertNotIn('one', first['id'])
        self.assertEqual(len(self.store.list()), 2)

    def test_public_entries_carry_no_path(self):
        self.store.add(str(self.folder('one')))
        for item in self.store.list(paths=False):
            self.assertEqual(set(item), {'id', 'name', 'pinned', 'used', 'default', 'missing'})
        for item in self.store.list(paths=True):
            self.assertTrue(Path(item['path']).is_absolute())

    def test_pinned_first_then_recently_used(self):
        one = self.store.add(str(self.folder('one')))
        two = self.store.add(str(self.folder('two')))
        self.store.touch(Path(one['path']), now=100)
        self.store.touch(Path(two['path']), now=200)
        self.store.touch(self.default, now=50)
        self.assertEqual([item['name'] for item in self.store.list()], ['two', 'one', 'app'])
        self.store.pin(one['id'], True)
        self.assertEqual([item['name'] for item in self.store.list()], ['one', 'two', 'app'])
        self.assertTrue(self.store.list()[0]['pinned'])
        self.store.pin(one['id'], False)
        self.assertEqual(self.store.list()[0]['name'], 'two')

    def test_removed_workspaces_are_no_longer_allowed(self):
        one = self.store.add(str(self.folder('one')))
        self.assertTrue(self.store.allowed(one['path']))
        self.store.remove(one['id'])
        self.assertFalse(self.store.allowed(one['path']))
        for action in (lambda: self.store.get(one['id']), lambda: self.store.remove(one['id']),
                       lambda: self.store.pin(one['id'], True), lambda: self.store.get('../x')):
            with self.assertRaises(ApiError) as caught:
                action()
            self.assertEqual(caught.exception.code, 'WORKSPACE_UNKNOWN')

    def test_the_deepest_workspace_holds_a_folder(self):
        outer = self.store.add(str(self.folder('outer')))
        inner = self.store.add(str(self.folder('outer/inner')))
        self.folder('outer/inner/src')
        self.assertEqual(self.store.containing(self.root / 'outer' / 'inner' / 'src'), Path(inner['path']))
        self.assertEqual(self.store.containing(self.root / 'outer'), Path(outer['path']))
        self.assertIsNone(self.store.containing(self.root / 'elsewhere'))
        self.assertIsNone(self.store.containing(self.root))

    def test_kept_across_restarts(self):
        one = self.store.add(str(self.folder('one')))
        self.store.pin(one['id'], True)
        self.store.close()
        self.store = self.open()
        self.assertEqual(self.store.get(one['id'])['pinned'], True)
        self.assertTrue(self.store.allowed(one['path']))

    def test_a_limit_on_how_many(self):
        for index in range(workspaces.LIMIT - 1):
            self.store.add(str(self.folder('w%02d' % index)))
        with self.assertRaises(ApiError) as caught:
            self.store.add(str(self.folder('one-more')))
        self.assertEqual(caught.exception.code, 'WORKSPACE_LIMIT')

    @unittest.skipIf(os.name == 'nt', 'descriptors are POSIX only')
    def test_descriptors_are_pinned_and_a_missing_folder_says_so(self):
        one = self.store.add(str(self.folder('one')))
        (Path(one['path']) / 'inside').mkdir()
        descriptor = self.store.descriptor(Path(one['path']))
        try:
            self.assertIn('inside', os.listdir(descriptor))
        finally:
            os.close(descriptor)
        self.store.remove(one['id'])
        with self.assertRaises(ApiError) as caught:
            self.store.descriptor(Path(one['path']))
        self.assertEqual(caught.exception.code, 'WORKSPACE_UNKNOWN')
        two = self.store.add(str(self.folder('two')))
        self.store.close()
        os.rmdir(two['path'])
        self.store = self.open()
        self.assertTrue(self.store.get(two['id'])['missing'])
        with self.assertRaises(ApiError) as caught:
            self.store.descriptor(Path(two['path']))
        self.assertEqual(caught.exception.code, 'WORKSPACE_MISSING')

    @unittest.skipIf(os.name == 'nt', 'descriptors are POSIX only')
    def test_a_folder_swapped_for_a_link_is_not_reopened(self):
        two = self.store.add(str(self.folder('two')))
        self.store.close()
        os.rmdir(two['path'])
        os.symlink(self.home, two['path'])
        self.store = self.open()
        with self.assertRaises(ApiError) as caught:
            self.store.descriptor(Path(two['path']))
        self.assertEqual(caught.exception.code, 'WORKSPACE_MISSING')


if __name__ == '__main__':
    unittest.main()
