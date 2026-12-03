"""Owner-free witnesses for locked web evidence and original published notice bytes."""
import hashlib
from io import BytesIO
import json
from pathlib import Path
import runpy
import tarfile
import tempfile
import unittest

from notice_payload import STUDIO, verify

ROOT = Path(__file__).parent
archive_notice = runpy.run_path(str(ROOT / 'published-notices.py'))['archive_notice']
web_sections = runpy.run_path(str(ROOT / 'studio-notice.py'))['web_sections']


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
        locked.write_text(json.dumps({'packages': {package: dict(metadata, integrity='locked')}}))
        source = {'fixture 1.2.3': {'integrity': 'locked', 'license': 'MIT', 'package_file': 'LICENSE',
                                    'sha256': hashlib.sha256(grant).hexdigest()}}
        self.assertTrue(any('fixture 1.2.3' in names and text.encode() == grant
                            for _, names, text in web_sections([package], self.root, source, ['MIT'])))
        with self.assertRaises(ValueError):
            web_sections([package], self.root, source, ['ISC'])
        path.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            web_sections([package], self.root, source, ['MIT'])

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


if __name__ == '__main__':
    unittest.main()
