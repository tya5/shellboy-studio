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
import notice_packages

ROOT = Path(__file__).parent
published = runpy.run_path(str(ROOT / 'published-notices.py'))
archive_notice = published['archive_notice']
published_files = published['published_files']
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

    def test_the_package_list_comes_from_beside_the_notice_in_each_archive(self):
        member = f'shellboy-v1.0.0-x/{STUDIO}'
        digests = {}
        for asset, files in {'a.zip': {member: b'notice', 'shellboy-v1.0.0-x/THIRD-PARTY-PACKAGES.csv': b'list'},
                             'b.zip': {member: b'notice'}}.items():
            with zipfile.ZipFile(self.root / asset, 'w') as archive:
                for name, data in files.items():
                    archive.writestr(name, data)
            digests[asset] = hashlib.sha256((self.root / asset).read_bytes()).hexdigest()
        self.assertEqual(published_files(self.root, {'a.zip': member}, digests), (b'notice', b'list'))
        # A pin whose archive has no package list fails, as one without a notice does.
        with self.assertRaises(ValueError):
            published_files(self.root, {'a.zip': member, 'b.zip': member}, digests)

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
            'web-runtime': b'Copyright (c) 2020 Fixture Runtime\nruntime grant',
            'web-tool': b'Copyright (c) 2021 Fixture Tool\ntool grant',
            'web-dev': b'Fixture copyright and development grant',
        }
        web_lock, web_sources, web_archives = {}, {}, {}
        for name, web_grant in web_grants.items():
            flags = {'dev': True} if name != 'web-runtime' else {}
            row, source, archive = self.npm_fixture(name, web_grant, **flags)
            web_lock[f'node_modules/{name}'] = row
            web_sources[f'{name} 1.0.0'] = source
            web_archives[name] = archive
        # The bundle holds Studio's own module, a runtime package, and a tool's injected helper; web-dev is a
        # build tool only, so it has no review entry and is not in the notice (Studio #622).
        del web_sources['web-dev 1.0.0']
        (web_root / 'app').mkdir()
        # Material copied into Studio's own source names itself beside the copy (Studio #622).
        copied_text = b'Copyright (c) 2022 Fixture Icons\nicon grant'
        (self.root / 'icons-LICENSE').write_bytes(copied_text)
        (web_root / 'app/main.ts').write_text('// Third-party material: icons 2.0.0 (tools/notice-sources/copied.json)\n')
        copied = {'icons 2.0.0': {'licenses': ['ISC'], 'sha256': hashlib.sha256(copied_text).hexdigest(),
                                  'upstream_file': 'icons-LICENSE', 'upstream_url': 'https://example.org/icons'}}
        write('copied.json', copied)
        shipped = {'modules': ['\0web-tool/helper.js', 'app/main.ts?raw', 'node_modules/web-runtime/index.js'], 'assets': ['app/main.ts']}

        def bundle(**change):
            (web_root / 'shipped-modules.json').write_text(json.dumps(shipped | change))

        bundle()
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

        def refused():
            self.assertNotEqual(generate(full).returncode, 0)
            self.assertFalse(output.exists())

        result = generate(full)
        self.assertEqual(result.returncode, 0, result.stderr)
        notice = output.read_bytes()
        self.assertIn(grant, notice)
        for name in ('web-runtime', 'web-tool'):
            self.assertIn(f'{name} 1.0.0'.encode(), notice)
            self.assertIn(web_grants[name], notice)
        self.assertNotIn(b'web-dev', notice)
        self.assertIn(copied_text, notice)
        # The first screen: license kinds and package counts.
        self.assertIn(b'<tr><td>MIT</td><td>3</td></tr>', notice)
        self.assertLess(notice.index(b'<table>'), notice.index(b'<h2>'))
        self.assertEqual((self.root / 'THIRD-PARTY-PACKAGES.csv').read_bytes(), (
            'package,version,license,copyright,parts\r\n'
            'fixture,1.0.0,MIT,,Studio\r\n'
            'icons,2.0.0,ISC,Copyright (c) 2022 Fixture Icons,Studio\r\n'
            'web-runtime,1.0.0,MIT,Copyright (c) 2020 Fixture Runtime,Studio\r\n'
            'web-tool,1.0.0,MIT,Copyright (c) 2021 Fixture Tool,Studio\r\n').encode())
        output.unlink()
        for report in cases:
            with self.subTest(report=report):
                self.assertNotEqual(generate(report).returncode, 0)
                self.assertFalse(output.exists())
        # A bundled module of no locked package, an unknown injected helper, or a path outside Studio's source.
        for modules in (['node_modules/unlocked/index.js'], ['\0unknown-tool/x.js'], ['../outside.js'], ['app/missing.ts']):
            with self.subTest(modules=modules):
                bundle(modules=modules)
                refused()
        bundle()
        # A copy without a reviewed notice, and a reviewed notice no shipped file names.
        write('copied.json', {})
        refused()
        write('copied.json', copied | {'other 1.0.0': copied['icons 2.0.0']})
        refused()
        write('copied.json', copied)
        # A review entry of a package the bundle does not ship.
        write('web.json', web_sources | {'web-dev 1.0.0': self.npm_fixture('web-dev', web_grants['web-dev'])[1]})
        refused()
        web_sources['web-tool 1.0.0']['package_files']['LICENSE'] = hashlib.sha256(b'wrong grant').hexdigest()
        write('web.json', web_sources)
        refused()
        web_sources['web-tool 1.0.0']['package_files']['LICENSE'] = hashlib.sha256(web_grants['web-tool']).hexdigest()
        write('web.json', web_sources)
        archive = web_archives['web-tool']
        original_archive = archive.read_bytes()
        archive.write_bytes(original_archive + b'changed')
        refused()
        archive.write_bytes(original_archive)
        row, source, _ = self.npm_fixture('web-off-policy', b'Unapproved grant', license='MPL-2.0')
        lock_path = web_root / 'package-lock.json'
        lock_path.write_text(json.dumps({'packages': web_lock | {'node_modules/web-off-policy': row}}))
        write('web.json', web_sources | {'web-off-policy 1.0.0': source})
        bundle(modules=shipped['modules'] + ['node_modules/web-off-policy/index.js'])
        refused()
        lock_path.write_text(json.dumps({'packages': web_lock}))
        write('web.json', web_sources)
        bundle()
        (self.root / 'LICENSE').write_bytes(grant + b' changed')
        refused()
        (self.root / 'LICENSE').write_bytes(grant)
        self.assertEqual(generate(full).returncode, 0)


class PackageList(unittest.TestCase):
    def test_copyright_lines_name_holders_only(self):
        text = ('MIT License\n\nCopyright (c) 2020 Holder <h@example.org>\n  (c) 2021 Other\n'
                'COPYRIGHT AND PERMISSION NOTICE\nCopyright [yyyy] [name of copyright owner]\n'
                'Copyright (c) <year> <copyright holders>\nCopyright (c) 2020 Holder <h@example.org>\n')
        self.assertEqual(notice_packages.copyright_lines([text]),
                         ['(c) 2021 Other', 'Copyright (c) 2020 Holder <h@example.org>'])

    def test_the_copyright_rule_is_the_shared_contract(self):
        clause = '(c) You must retain, in the Source form of any Derivative Works that You distribute, all notices'
        first = f'{clause}\n(c) 2019 Alpha\nCopyright (c) 2020 Beta\n'
        second = '  © Gamma\nCOPYRIGHT AND PERMISSION NOTICE\nCopyright [yyyy] [name of copyright owner]\n(C) Delta\n'
        expected = ['(c) 2019 Alpha', 'Copyright (c) 2020 Beta', '© Gamma']
        self.assertEqual(notice_packages.copyright_lines([first, second]), expected)
        self.assertEqual(notice_packages.copyright_lines([second, first, first]), expected)

    def test_merge_unites_parts_and_refuses_a_disagreement(self):
        def rows(part, *items):
            return notice_packages.parse(notice_packages.render(
                [notice_packages.row(name, '1.0.0', [license], [f'Copyright (c) {name}'], part) for name, license in items]), part)

        merged = notice_packages.merge(rows('Studio', ('a', 'MIT'), ('b', 'MIT')), rows('Core', ('b', 'MIT'), ('c', 'ISC')),
                                       rows('Services', ('a', 'MIT'), ('b', 'MIT')))
        self.assertEqual({item['package']: item['parts'] for item in merged},
                         {'a': 'Studio; Services', 'b': 'Studio; Core; Services', 'c': 'Core'})
        with self.assertRaises(ValueError):
            notice_packages.merge(rows('Studio', ('a', 'MIT')), rows('Core', ('a', 'Apache-2.0')))
        with self.assertRaises(ValueError):
            notice_packages.parse(notice_packages.render([notice_packages.row('a', '1', ['MIT'], [], 'Studio')]), 'Core')
        with self.assertRaises(ValueError):
            notice_packages.parse(b'package,version,license\r\na,1,MIT\r\n', 'Core')


if __name__ == '__main__':
    unittest.main()
