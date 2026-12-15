"""Owner-free witnesses for locked web evidence and original published notice bytes."""
from base64 import b64encode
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


class NoticeFixtures(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def npm_fixture(self, name, grant, license='MIT', **flags):
        metadata = {'name': name, 'version': '1.0.0', 'license': license}
        archive_path = self.root / f'{name}.tgz'
        with tarfile.open(archive_path, 'w:gz') as archive:
            for path, data in {'package/package.json': json.dumps(metadata).encode(),
                               'package/LICENSE': grant}.items():
                member = tarfile.TarInfo(path)
                member.size = len(data)
                archive.addfile(member, BytesIO(data))
        integrity = 'sha512-' + b64encode(hashlib.sha512(archive_path.read_bytes()).digest()).decode('ascii')
        row = dict(version='1.0.0', license=license, integrity=integrity, resolved=archive_path.as_uri(), **flags)
        source = dict(integrity=integrity, license=license, package_files={'LICENSE': hashlib.sha256(grant).hexdigest()})
        return row, source, archive_path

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
        web_root = self.root / 'web'
        web_root.mkdir()
        web_grants = {
            'web-runtime': b'Fixture copyright and runtime grant',
            'web-dev': b'Fixture copyright and development grant',
            'web-shared-optional': b'Fixture shared optional grant',
        }
        web_lock, web_sources, web_archives = {}, {}, {}
        for name, web_grant in web_grants.items():
            flags = {'dev': True} if name == 'web-dev' else {'devOptional': True} if name == 'web-shared-optional' else {}
            row, source, archive = self.npm_fixture(name, web_grant, **flags)
            web_lock[f'node_modules/{name}'] = row
            if name != 'web-dev':
                web_sources[f'{name} 1.0.0'] = source
            web_archives[name] = archive
        (web_root / 'package-lock.json').write_text(json.dumps({'packages': web_lock}))
        write('web.json', web_sources)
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
        for name, web_grant in web_grants.items():
            check = self.assertNotIn if name == 'web-dev' else self.assertIn
            check(f'{name} 1.0.0'.encode(), notice)
            check(web_grant, notice)
        output.unlink()
        for report in cases:
            with self.subTest(report=report):
                self.assertNotEqual(generate(report).returncode, 0)
                self.assertFalse(output.exists())
        web_sources['web-runtime 1.0.0']['package_files']['LICENSE'] = hashlib.sha256(b'wrong grant').hexdigest()
        write('web.json', web_sources)
        self.assertNotEqual(generate(full).returncode, 0)
        self.assertFalse(output.exists())
        web_sources['web-runtime 1.0.0']['package_files']['LICENSE'] = hashlib.sha256(web_grants['web-runtime']).hexdigest()
        write('web.json', web_sources)
        archive = web_archives['web-shared-optional']
        original_archive = archive.read_bytes()
        archive.write_bytes(original_archive + b'changed')
        self.assertNotEqual(generate(full).returncode, 0)
        self.assertFalse(output.exists())
        archive.write_bytes(original_archive)
        row, source, _ = self.npm_fixture('web-off-policy', b'Unapproved grant', license='MPL-2.0', optional=True)
        lock_path = web_root / 'package-lock.json'
        lock_path.write_text(json.dumps({'packages': web_lock | {'node_modules/web-off-policy': row}}))
        write('web.json', web_sources | {'web-off-policy 1.0.0': source})
        self.assertNotEqual(generate(full).returncode, 0)
        self.assertFalse(output.exists())
        lock_path.write_text(json.dumps({'packages': web_lock}))
        write('web.json', web_sources)
        (self.root / 'LICENSE').write_bytes(grant + b' changed')
        self.assertNotEqual(generate(full).returncode, 0)
        self.assertFalse(output.exists())


if __name__ == '__main__':
    unittest.main()
