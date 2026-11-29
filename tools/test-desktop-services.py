"""Exercise verified asset staging with synthetic release archives."""
import hashlib
import io
import os
from pathlib import Path
import tarfile
import tempfile
import unittest

from desktop_services import RECIPES, TARGETS, binary_archive, stage


def archive(path, entries):
    with tarfile.open(path, 'w:gz') as tar:
        for name, content in entries.items():
            member = tarfile.TarInfo(name)
            member.size = len(content)
            member.mode = 0o755 if name.startswith("shellboy-") else 0o644
            tar.addfile(member, io.BytesIO(content))


class DesktopServices(unittest.TestCase):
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


if __name__ == '__main__':
    unittest.main()
