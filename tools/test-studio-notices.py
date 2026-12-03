"""Owner-free witnesses for locked web evidence and original published notice bytes."""
import hashlib
from io import BytesIO
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tarfile
import tempfile
import unittest
import zipfile

from notice_payload import STUDIO, verify

ROOT = Path(__file__).parent
published = runpy.run_path(str(ROOT / 'published-notices.py'))
archive_notice = published['archive_notice']
matching_notice = published['matching_notice']
generator = runpy.run_path(str(ROOT / 'studio-notice.py'))
web_sections = generator['web_sections']


class NoticeFixtures(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def test_exact_web_grant_and_attribution(self):
        package = 'node_modules/fixture'
        (self.root / package).mkdir(parents=True)
        grant = b'Fixture copyright and full grant\n'
        path = self.root / package / 'LICENSE'
        path.write_bytes(grant)
        metadata = {'name': 'fixture', 'version': '1.2.3', 'license': 'MIT'}
        (path.parent / 'package.json').write_text(json.dumps(metadata))
        locked = self.root / 'package-lock.json'
        locked.write_text(json.dumps({'packages': {package: dict(metadata, integrity='locked'),
                                              'node_modules/dev-fixture': {'dev': True}}}))
        source = {'fixture 1.2.3': {'integrity': 'locked', 'license': 'MIT', 'package_file': 'LICENSE',
                                    'sha256': hashlib.sha256(grant).hexdigest()}}
        self.assertTrue(any('fixture 1.2.3' in names and text.encode() == grant
                            for _, names, text in web_sections(self.root, source, ['MIT'])))
        with self.assertRaises(ValueError):
            web_sections(self.root, source, ['ISC'])
        path.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            web_sections(self.root, source, ['MIT'])

    def test_upstream_notice_must_be_present_in_checksum_verified_archive(self):
        filename = 'artifact.tar.gz'
        path = self.root / filename
        notice = b'<!doctype html><p>upstream fixture\r\n</p>'
        entry = tarfile.TarInfo(STUDIO)
        entry.size = len(notice)
        with tarfile.open(path, 'w:gz') as archive:
            archive.addfile(entry, BytesIO(notice))
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        self.assertEqual(archive_notice(self.root, filename, STUDIO, digest), notice)
        with self.assertRaises(ValueError):
            archive_notice(self.root, filename, STUDIO, '0' * 64)
        with self.assertRaises(ValueError):
            archive_notice(self.root, filename, 'missing.html', digest)
        with self.assertRaises(ValueError):
            verify(self.root, lambda _: notice)

    def test_all_matching_target_archives_must_agree(self):
        filename = 'windows.zip'
        other = 'macos.zip'
        digests = {}
        members = {filename: STUDIO, other: STUDIO}
        for asset in members:
            path = self.root / asset
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr(STUDIO, asset.encode())
            digests[asset] = hashlib.sha256(path.read_bytes()).hexdigest()
        with self.assertRaises(ValueError):
            matching_notice(self.root, members, digests)
        with zipfile.ZipFile(self.root / other, 'w') as archive:
            archive.writestr(STUDIO, filename.encode())
        digests[other] = hashlib.sha256((self.root / other).read_bytes()).hexdigest()
        self.assertEqual(matching_notice(self.root, members, digests), filename.encode())

    def test_generator_refuses_missing_coverage_or_changed_grant(self):
        package = {'id': 'fixture-id', 'name': 'fixture', 'version': '1.0.0',
                   'source': 'registry+https://github.com/rust-lang/crates.io-index',
                   'manifest_path': str(self.root / 'Cargo.toml')}
        grant = b'Reviewed fixture grant'
        (self.root / 'LICENSE').write_bytes(grant)
        sources = {'packages': {'fixture 1.0.0': {'licenses': ['MIT'], 'package_file': 'LICENSE',
                   'sha256': hashlib.sha256(grant).hexdigest()}}, 'templates': {}}

        def write(name, data):
            path = self.root / name
            path.write_text(json.dumps(data), encoding='utf-8')
            return path

        write('sources.json', sources)
        web_package = 'node_modules/web-fixture'
        web_root = self.root / 'web'
        web_package_dir = web_root / web_package
        web_package_dir.mkdir(parents=True)
        metadata = {'name': 'web-fixture', 'version': '1.0.0', 'license': 'MIT'}
        (web_package_dir / 'package.json').write_text(json.dumps(metadata))
        web_grant = b'Web fixture copyright and complete grant'
        (web_package_dir / 'LICENSE').write_bytes(web_grant)
        # The synthetic production bundle does not load this runtime lock entry.
        (web_root / 'dist').mkdir()
        (web_root / 'dist' / 'main.js').write_text('globalThis.app = true;', encoding='utf-8')
        (web_root / 'package-lock.json').write_text(json.dumps({
            'packages': {web_package: dict(metadata, integrity='locked')},
        }))
        write('web.json', {'web-fixture 1.0.0': {
            'integrity': 'locked', 'license': 'MIT', 'package_file': 'LICENSE',
            'sha256': hashlib.sha256(web_grant).hexdigest(),
        }})
        locked = write('locked.json', [package['id']])
        output = self.root / STUDIO
        item = {'crate': package, 'requirement': 'MIT', 'path': None}
        association = {'id': 'MIT', 'name': 'MIT', 'text': 'Fallback text', 'used_by': [item]}
        full = {'crates': [{'package': package}], 'licenses': [association],
                'selected_requirements': {package['id']: ['MIT']}}
        cases = [
            {'crates': [], 'licenses': [], 'selected_requirements': {}},
            dict(full, selected_requirements={package['id']: ['MIT', 'Apache-2.0 WITH LLVM-exception']}),
        ]
        def generate(report):
            return subprocess.run(
                [sys.executable, '-B', str(ROOT / 'studio-notice.py'), str(write('report.json', report)),
                 str(locked), str(output), str(self.root), str(web_root)],
                capture_output=True, text=True,
            )

        result = generate(full)
        self.assertEqual(result.returncode, 0, result.stderr)
        notice = output.read_bytes()
        self.assertIn(grant, notice)
        self.assertIn(b'web-fixture 1.0.0', notice)
        self.assertIn(web_grant, notice)
        output.unlink()
        for report in cases:
            with self.subTest(report=report):
                self.assertNotEqual(generate(report).returncode, 0)
                self.assertFalse(output.exists())
        (self.root / 'LICENSE').write_bytes(grant + b' changed')
        self.assertNotEqual(generate(full).returncode, 0)
        self.assertFalse(output.exists())


if __name__ == '__main__':
    unittest.main()
