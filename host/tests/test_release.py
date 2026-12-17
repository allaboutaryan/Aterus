from pathlib import Path
import json
import tempfile
import unittest
import zipfile
import release


class ReleaseTests(unittest.TestCase):
    def test_runtime_secrets_are_excluded_and_required_sources_checked(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);source=root/'source';source.mkdir()
            for name in release.LICENSE_FILES:(root/name).write_text('license')
            for name in release.FILES:
                (source/name).parent.mkdir(parents=True,exist_ok=True)
                (source/name).write_text('source')
            (source/'public').mkdir();(source/'public'/'app.js').write_text('public code')
            (source/'public'/'.secret').write_text('private')
            (source/'.aterus-data').mkdir();(source/'.aterus-data'/'aterus.db').write_text('private')
            (source/'.env').write_text('private')
            output=root/'release.zip';release.build(source,output)
            with zipfile.ZipFile(output) as archive:
                self.assertIn('Aterus/aterus.py',archive.namelist())
                self.assertFalse(any('secret' in name or '.env' in name or '.aterus-data' in name for name in archive.namelist()))
            (source/'aterus.py').unlink()
            with self.assertRaises(ValueError):release.build(source,output)

    def test_every_host_module_ships_and_is_bundled(self):
        root=Path(release.__file__).resolve().parent
        modules={p.name for p in root.glob('*.py')}-{'release.py'}
        self.assertLessEqual(modules,set(release.FILES))
        spec=(root/'desktop.spec').read_text()
        self.assertIn('VERSION',release.FILES,'the version source ships with the host')
        for name in ('aterus','hub','http_server','routes','errors','agents','connectivity','push'):
            self.assertIn("'"+name+"'",spec,name+' must be a PyInstaller hidden import')

    def test_release_bundle_carries_the_license_files(self):
        host=Path(release.__file__).resolve().parent
        with tempfile.TemporaryDirectory() as directory:
            output=Path(directory)/'release.zip';release.build(host,output)
            with zipfile.ZipFile(output) as archive:
                names=archive.namelist()
                for name in ('LICENSE','LICENSE-MIT','LICENSE-APACHE','THIRD_PARTY_NOTICES.md'):
                    self.assertIn('Aterus/'+name,names)
                    self.assertEqual(archive.read('Aterus/'+name),(host.parent/name).read_bytes())
                for name in ('vendor/NOTICE.md','vendor/Python-LICENSE.txt','vendor/PyInstaller-COPYING.txt',
                             'vendor/bin/NOTICE.md','vendor/bin/cloudflared-LICENSE','vendor/pywinpty-LICENSE.txt','public/vendor/xterm-LICENSE.txt',
                             'vendor/push-licenses/NOTICE.md','vendor/push-licenses/cryptography-LICENSE','vendor/push-licenses/cffi-LICENSE',
                             'vendor/push-licenses/pycparser-LICENSE','requirements-push.txt'):
                    self.assertIn('Aterus/'+name,names)
        spec=(host/'desktop.spec').read_text()
        for name in release.LICENSE_FILES:
            self.assertIn("'"+name+"'",spec,name+' must ship inside the desktop app')
        # Missing license files make the build fail rather than ship without them.
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);source=root/'source';source.mkdir()
            for name in release.FILES:
                (source/name).parent.mkdir(parents=True,exist_ok=True);(source/name).write_text('source')
            (source/'public').mkdir()
            with self.assertRaises(ValueError):release.build(source,root/'release.zip')


class ReleaseDocuments(unittest.TestCase):
    # The two documents describing the build live beside host/, in release/, and never in dist/,
    # which is what the public site serves. host/Dockerfile.security copies release/ into the image
    # so these run sealed: if either document moves back, or the version it describes drifts from
    # host/VERSION, the container suite says so and not only npm test.
    def documents(self):
        root=Path(release.__file__).resolve().parent.parent/'release'
        self.assertTrue(root.is_dir(),'release/ sits beside host/ (host/Dockerfile.security copies it)')
        return root

    def test_both_documents_are_beside_host_and_never_inside_the_bundle(self):
        root=self.documents()
        for name in ('releases.json','RELEASE-NOTES.md'):
            self.assertTrue((root/name).is_file(),'release/'+name+' is where the release tooling reads it')
            self.assertNotIn(name,release.FILES,name+' never ships inside the host bundle')

    def test_the_described_build_is_the_version_the_host_reports(self):
        root=self.documents()
        version=(Path(release.__file__).resolve().parent/'VERSION').read_text().strip()
        described=json.loads((root/'releases.json').read_text())
        self.assertEqual(described['host_version'],version,'release/releases.json describes host/VERSION')
        self.assertIn(version,(root/'RELEASE-NOTES.md').read_text(),'the notes name the version being built')
