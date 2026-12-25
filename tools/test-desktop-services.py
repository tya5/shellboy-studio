"""Exercise verified asset staging with synthetic release archives."""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import desktop_services
import notice_payload

from desktop_services import RECIPES, TARGETS, binary_archive, stage


def archive(path, entries):
    with tarfile.open(path, 'w:gz') as tar:
        for name, content in entries.items():
            member = tarfile.TarInfo(name)
            member.size = len(content)
            member.mode = 0o755 if name.startswith("shellboy-") else 0o644
            tar.addfile(member, io.BytesIO(content))


class DesktopServices(unittest.TestCase):
    def test_pin_rejects_floating_refs_and_release_refuses_source_before_lookup(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pin = root / 'tools' / 'services-pin.toml'
            pin.parent.mkdir()
            revision = 'a' * 40
            pin.write_text(f'revision = "{revision}"\n')
            self.assertEqual(desktop_services.read_pin(root), ('revision', revision))
            with patch('desktop_services.subprocess.check_output') as lookup:
                with self.assertRaisesRegex(ValueError, revision):
                    desktop_services.require_published_tag(desktop_services.read_pin(root))
                lookup.assert_not_called()
                pin.write_text('version = "v1.2.3"\n')
                lookup.return_value = b'{"isDraft":false,"isPrerelease":false,"tagName":"v1.2.3"}'
                self.assertEqual(desktop_services.require_published_tag(desktop_services.read_pin(root)), 'v1.2.3')
            for invalid in ('revision = "main"', 'version = "latest"',
                            f'revision = "{revision}"\nversion = "v1.2.3"'):
                pin.write_text(invalid)
                with self.assertRaises(ValueError):
                    desktop_services.read_pin(root)

    def test_checkout_uses_only_exact_commit_reachable_from_main(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            upstream = root / 'upstream'
            upstream.mkdir()

            def git(*args):
                return subprocess.check_output(['git', '-C', str(upstream), *args], text=True).strip()

            git('init', '--quiet', '-b', 'main')
            git('config', 'user.name', 'fixture')
            git('config', 'user.email', 'fixture@example.invalid')
            git('commit', '--quiet', '--allow-empty', '-m', 'pinned')
            pin = git('rev-parse', 'HEAD')
            git('commit', '--quiet', '--allow-empty', '-m', 'advanced')
            git('checkout', '--quiet', '-b', 'task')
            git('commit', '--quiet', '--allow-empty', '-m', 'unlanded')
            off_main = git('rev-parse', 'HEAD')
            checkout = root / 'checkout'
            checkout.mkdir()
            with patch.object(desktop_services, 'REMOTE', str(upstream)):
                desktop_services.checkout_main(checkout, pin)
                with self.assertRaisesRegex(ValueError, 'not a commit on official Services main'):
                    desktop_services.checkout_main(checkout, off_main)

    def test_source_stage_copies_locked_outputs_and_producer_notice(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source, build, destination, notices = (root / name for name in ('source', 'target', 'out', 'notices'))
            target = 'x86_64-pc-windows-msvc'
            source.mkdir()
            notices.mkdir()
            (source / 'LICENSE').write_bytes(b'MIT')
            for folder, name in (('docs', 'manual.md'), ('recipes', 'SKILL.md')):
                (source / folder).mkdir()
                (source / folder / name).write_bytes(b'producer data')

            def run(args, *, cwd, check):
                self.assertEqual(cwd, source)
                self.assertTrue(check)
                self.assertIn('build', args)
                self.assertIn('--locked', args)
                output = build / target / 'release' / 'shellboy-acp.exe'
                output.parent.mkdir(parents=True)
                output.write_bytes(b'producer binary')

            metadata = {'packages': [{'targets': [{'kind': ['bin'], 'name': 'shellboy-acp'}]}]}
            with patch('desktop_services.subprocess.run', side_effect=run), patch(
                'desktop_services.subprocess.check_output', return_value=json.dumps(metadata)
            ) as cargo_metadata:
                desktop_services.stage_source(source, build, target, destination)
            self.assertIn('--locked', cargo_metadata.call_args.args[0])
            self.assertEqual(cargo_metadata.call_args.kwargs['cwd'], source)
            self.assertEqual((destination / 'bin/shellboy-acp.exe').read_bytes(), b'producer binary')
            self.assertEqual((destination / 'recipes/SKILL.md').read_bytes(), b'producer data')
            revision = 'a' * 40
            producer = root / 'producer'
            notice = desktop_services.source_notice_path(producer, revision)
            notice.parent.mkdir(parents=True)
            notice.write_bytes(b'producer notice')
            with self.assertRaisesRegex(ValueError, 'exact Services revision'):
                desktop_services.copy_source_notice(producer, notices, 'b' * 40)
            desktop_services.copy_source_notice(producer, notices, revision)
            self.assertEqual((notices / notice_payload.SERVICES).read_bytes(), b'producer notice')

    def test_verifies_before_staging_and_keeps_recipe_support_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            assets = root / 'assets'
            assets.mkdir()
            recipe = 'recipes/demo/SKILL.md'
            helper = 'recipes/demo/example.sh'
            archive(assets / RECIPES, {'LICENSE': b'MIT', recipe: b'# Demo', helper: b'example', 'docs/companion.md': b'companion'})
            for target in TARGETS:
                files = {'shellboy-new-tool' + ('.exe' if 'windows' in target else ''): target.encode()}
                archive(assets / binary_archive(target), {'LICENSE': b'MIT', **files})
            manifest = ''.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n' for p in sorted(assets.iterdir()))
            lock = root / 'lock'
            lock.write_text(manifest, encoding='ascii')
            sums = assets / 'SHA256SUMS'
            sums.write_text(manifest, encoding='ascii')
            for target in TARGETS:
                out = root / target
                stage(assets, target, out, lock)
                suffix = '.exe' if 'windows' in target else ''
                tool = out / 'bin' / f'shellboy-new-tool{suffix}'
                self.assertEqual(tool.read_bytes(), target.encode())
                if os.name != 'nt':
                    self.assertTrue(os.access(tool, os.X_OK))
                self.assertEqual((out / recipe).read_bytes(), b'# Demo')
                self.assertEqual((out / helper).read_bytes(), b'example')
                self.assertEqual((out / 'docs/companion.md').read_bytes(), b'companion')
            rejected = root / 'rejected'
            (assets / RECIPES).write_bytes(b'corrupt')
            with self.assertRaisesRegex(ValueError, 'checksum mismatch'):
                stage(assets, TARGETS[0], rejected, lock)
            self.assertFalse(rejected.exists())
            sums.write_text(manifest.replace(manifest[:64], '0' * 64), encoding='ascii')
            with self.assertRaisesRegex(ValueError, 'differs from Studio pin'):
                stage(assets, TARGETS[0], rejected, lock)
            self.assertFalse(rejected.exists())


    def test_a_binary_archive_may_carry_the_notice_and_the_package_list_and_nothing_else(self):
        target = 'x86_64-unknown-linux-gnu'
        base = {'LICENSE': b'MIT', 'shellboy-new-tool': b'tool'}
        notices = {desktop_services.NOTICE: b'<html>', 'THIRD-PARTY-PACKAGES.csv': b'package,version\r\n'}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, entries in (('with-list', {**base, **notices}), ('without-list', base)):
                archive(root / f'{name}.tar.gz', entries)
                desktop_services.extract(root / f'{name}.tar.gz', root / name, target)
                # The notices are read from the published assets, not staged from the binary archive.
                self.assertEqual(sorted(path.name for path in (root / name).iterdir()), ['LICENSE', 'shellboy-new-tool'])
            for name, entries, error in (
                    ('stranger', {**base, **notices, 'THIRD-PARTY-PACKAGES.txt': b'x'}, 'unexpected services binary archive entry'),
                    ('empty-list', {**base, 'THIRD-PARTY-PACKAGES.csv': b''}, 'invalid services notice member')):
                archive(root / f'{name}.tar.gz', entries)
                with self.assertRaisesRegex(ValueError, error):
                    desktop_services.extract(root / f'{name}.tar.gz', root / name, target)


if __name__ == '__main__':
    unittest.main()
