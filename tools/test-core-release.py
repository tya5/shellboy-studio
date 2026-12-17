"""Owner-free tests for fetching and verifying the published Core release asset."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import core_release

ROOT = Path(__file__).resolve().parents[1]
TAG = "v1.2.3"


def make_asset(directory, target, payload=b"core", sums=True, digest=None):
    name = core_release.asset_name(TAG, target)
    member = f"shellboy-{TAG}-{target}/{core_release.executable(target)}"
    path = directory / name
    if name.endswith(".zip"):
        with zipfile.ZipFile(path, "w") as bundle:
            bundle.writestr(member, payload)
    else:
        with tarfile.open(path, "w:gz") as bundle:
            info = tarfile.TarInfo(member)
            info.size = len(payload)
            bundle.addfile(info, io.BytesIO(payload))
    if sums:
        digest = digest or hashlib.sha256(path.read_bytes()).hexdigest()
        (directory / "SHA256SUMS").write_text(f"{'0' * 64}  install.sh\n{digest}  {name}\n")
    return path


class CoreRelease(unittest.TestCase):
    def test_every_studio_desktop_target_has_a_core_asset(self):
        recipes = json.loads((ROOT / ".github/studio-release-targets.json").read_text())["include"]
        for row in recipes:
            with self.subTest(target=row["target"]):
                core_release.asset_name(TAG, row["target"])

    def test_unknown_target_or_tag_is_refused(self):
        with self.assertRaises(ValueError):
            core_release.asset_name(TAG, "aarch64-unknown-linux-gnu")
        with self.assertRaises(ValueError):
            core_release.asset_name("main", "aarch64-apple-darwin")

    def test_checksum_and_extraction(self):
        for target in core_release.CORE_TARGETS:
            with self.subTest(target=target), tempfile.TemporaryDirectory() as tmp:
                directory = Path(tmp)
                archive = make_asset(directory, target)
                self.assertEqual(core_release.verify_checksum(directory, TAG, target), archive)
                self.assertEqual(core_release.member_bytes(archive, TAG, target), b"core")

    def test_mismatch_missing_and_duplicate_fail(self):
        target = "aarch64-apple-darwin"
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            make_asset(directory, target, digest="1" * 64)
            with self.assertRaises(ValueError):
                core_release.verify_checksum(directory, TAG, target)
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            make_asset(directory, target, sums=False)
            with self.assertRaises(ValueError):
                core_release.verify_checksum(directory, TAG, target)
            (directory / "SHA256SUMS").write_text(f"{'0' * 64}  install.sh\n")
            with self.assertRaises(ValueError):
                core_release.verify_checksum(directory, TAG, target)
            name = core_release.asset_name(TAG, target)
            (directory / "SHA256SUMS").write_text(f"{'1' * 64}  {name}\n{'2' * 64}  {name}\n")
            with self.assertRaises(ValueError):
                core_release.verify_checksum(directory, TAG, target)

    def test_unpublished_release_is_refused(self):
        def run(argv, *, text):
            return json.dumps({"isDraft": True, "isPrerelease": False, "tagName": TAG})
        with self.assertRaises(ValueError):
            core_release.require_published(TAG, run=run)

    def test_failed_download_is_an_error(self):
        def run(argv, *, check):
            raise subprocess.CalledProcessError(1, argv)
        with self.assertRaises(subprocess.CalledProcessError):
            core_release.download(TAG, "aarch64-apple-darwin", Path("."), run=run)


if __name__ == "__main__":
    unittest.main()
