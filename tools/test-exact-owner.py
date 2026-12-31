"""Isolated, network-free identity gate tests. No owner binary is executed."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True

FIXTURE_VERSION = "91.2.3"
WRONG_VERSION = "91.2.4"
FIXTURE_PROTOCOL = 92

spec = importlib.util.spec_from_file_location("exact_owner", Path(__file__).with_name("exact-owner.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class ExactOwner(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="studio-identity-fixture-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.env = {**os.environ, "HOME": str(self.root), "GIT_CONFIG_GLOBAL": os.devnull,
                    "GIT_CONFIG_NOSYSTEM": "1", "GIT_TERMINAL_PROMPT": "0"}
        for key in list(self.env):
            if key.startswith("GIT_") and key not in ("GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_TERMINAL_PROMPT"):
                del self.env[key]
        self.owner = self.root / "owner"
        self.owner.mkdir()
        self.run_git("init")
        self.run_git("config", "user.name", "Synthetic fixture")
        self.run_git("config", "user.email", "fixture@example.invalid")
        self.run_git("remote", "add", "origin", gate.OFFICIAL)
        self.manifest = self.owner / "Cargo.toml"
        self.manifest.write_text(f'[package]\nname="shellboy"\nversion="{FIXTURE_VERSION}"\n', encoding="utf-8")
        self.schema = self.owner / "docs/reference/protocol.schema.json"
        self.schema.parent.mkdir(parents=True)
        self.schema.write_text(json.dumps({"protocol_version": FIXTURE_PROTOCOL}), encoding="utf-8")
        self.run_git("add", "Cargo.toml", "docs/reference/protocol.schema.json")
        self.run_git("commit", "-m", "Synthetic source")
        self.commit = self.run_git("rev-parse", "HEAD")
        self.manifest_rev = self.commit
        self.studio = self.root / "studio"
        self.studio.mkdir()
        (self.studio / "Cargo.toml").write_text('[dependencies]\nshellboy={git="'+gate.OFFICIAL+'", rev="'+self.manifest_rev+'"}\n', encoding="utf-8")
        self.lock = self.studio / "Cargo.lock"
        self.write_lock()
        self.version = self.root / "binary-version.txt"
        self.version.write_text(f"shellboy {FIXTURE_VERSION} (protocol {FIXTURE_PROTOCOL})\n", encoding="utf-8")

    def run_git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.owner), *args], env=self.env,
                                       stderr=subprocess.DEVNULL, text=True, encoding="utf-8").strip()

    def write_lock(self, commit=None, version=FIXTURE_VERSION, repository=None, rev=None):
        self.lock.write_text('version=4\n[[package]]\nname="shellboy"\nversion="'+version+'"\nsource="git+'+(repository or gate.OFFICIAL)+'?rev='+(rev or self.manifest_rev)+'#'+(self.commit if commit is None else commit)+'"\n', encoding="utf-8")

    def check(self):
        return gate.verify(self.studio, self.owner, self.version)



    def test_exact_manifest_revision_accepts_clean_pair(self):
        evidence = self.check()
        self.assertEqual(evidence["manifest_revision"], self.manifest_rev)
        self.assertEqual(evidence["lock_commit"], self.manifest_rev)
        self.assertEqual(evidence["owner_commit"], self.manifest_rev)

    def test_same_version_different_commit_is_rejected(self):
        (self.owner / "fixture.txt").write_text("same version, distinct source\n", encoding="utf-8")
        self.run_git("add", "fixture.txt")
        self.run_git("commit", "-m", "Different source, unchanged version")
        self.write_lock(commit=self.run_git("rev-parse", "HEAD"))
        with self.assertRaisesRegex(ValueError, "manifest revision differs"):
            self.check()

    def test_wrong_checkout_is_rejected_even_with_correct_lock(self):
        (self.owner / "fixture.txt").write_text("different checkout\n", encoding="utf-8")
        self.run_git("add", "fixture.txt")
        self.run_git("commit", "-m", "Wrong checkout")
        with self.assertRaisesRegex(ValueError, "checkout differs"):
            self.check()


    def test_missing_lock(self):
        self.lock.unlink()
        with self.assertRaises(OSError): self.check()

    def test_missing_commit(self):
        self.write_lock(commit="")
        with self.assertRaisesRegex(ValueError, "commit missing"): self.check()

    def test_wrong_lock_commit(self):
        self.write_lock(commit="0"*40)
        with self.assertRaisesRegex(ValueError, "manifest revision differs"): self.check()

    def test_wrong_lock_version(self):
        self.write_lock(version=WRONG_VERSION)
        with self.assertRaisesRegex(ValueError, "locked owner package version"): self.check()

    def test_wrong_lock_repository(self):
        self.write_lock(repository="https://example.invalid/not-core")
        with self.assertRaisesRegex(ValueError, "locked owner source"): self.check()

    def test_wrong_lock_revision(self):
        self.write_lock(rev="0"*40)
        with self.assertRaisesRegex(ValueError, "locked owner source"): self.check()

    def test_wrong_manifest_pin(self):
        path = self.studio / "Cargo.toml"
        path.write_text(path.read_text(encoding="utf-8").replace(self.manifest_rev, "not-a-revision"), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "manifest revision missing or malformed"): self.check()

    def test_wrong_remote(self):
        self.run_git("remote", "set-url", "origin", "https://example.invalid/not-core")
        with self.assertRaisesRegex(ValueError, "wrong owner remote"): self.check()


    def test_dirty_source(self):
        self.manifest.write_text(self.manifest.read_text(encoding="utf-8")+"# modified\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "not clean"): self.check()

    def test_missing_source_manifest(self):
        self.manifest.unlink()
        with self.assertRaises(ValueError): self.check()

    def test_missing_binary_version(self):
        self.version.unlink()
        with self.assertRaises(OSError): self.check()

    def test_wrong_binary_version(self):
        self.version.write_text(f"shellboy {WRONG_VERSION} (protocol {FIXTURE_PROTOCOL})\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "wrong binary version"): self.check()

    def test_correct_package_with_wrong_protocol_is_rejected(self):
        self.version.write_text(f"shellboy {FIXTURE_VERSION} (protocol {FIXTURE_PROTOCOL + 1})\n",
                                encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "wrong binary version or protocol"): self.check()

    def test_schema_protocol_must_be_an_integer(self):
        self.schema.write_text(json.dumps({"protocol_version": str(FIXTURE_PROTOCOL)}), encoding="utf-8")
        self.run_git("commit", "-am", "Synthetic malformed schema")
        self.commit = self.manifest_rev = self.run_git("rev-parse", "HEAD")
        manifest = self.studio / "Cargo.toml"
        dependency = '[dependencies]\nshellboy={git="'+gate.OFFICIAL+'", rev="'+self.manifest_rev+'"}\n'
        manifest.write_text(dependency, encoding="utf-8")
        self.write_lock()
        with self.assertRaisesRegex(ValueError, "missing or invalid public schema protocol version"):
            self.check()

    def test_correct_version_with_extra_output_is_rejected(self):
        self.version.write_text(f"shellboy {FIXTURE_VERSION} (protocol {FIXTURE_PROTOCOL}) extra\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "wrong binary version"): self.check()

    def test_missing_owner_package(self):
        self.lock.write_text("version=4\npackage=[]\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "exactly one"): self.check()

    def test_duplicate_owner_packages(self):
        self.lock.write_text(self.lock.read_text(encoding="utf-8")+"[[package]]"+self.lock.read_text(encoding="utf-8").split("[[package]]", 1)[1], encoding="utf-8")
        with self.assertRaises(ValueError): self.check()


class StrictReleaseText(unittest.TestCase):
    def test_invalid_utf8_in_document_is_rejected(self):
        spec = importlib.util.spec_from_file_location("release_check", Path(__file__).with_name("check-release.py"))
        release = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(release)
        with tempfile.TemporaryDirectory(prefix="studio-invalid-utf8-") as tmp:
            root = Path(tmp)
            (root / "README.md").write_bytes(b"invalid utf8: \xff\n")
            (root / "AGENTS.md").write_text("Synthetic instructions\n", encoding="utf-8")
            (root / "docs").mkdir()
            with self.assertRaises(UnicodeDecodeError):
                release.local_links(root)

    def test_inline_code_is_not_a_link_but_code_link_text_is(self):
        spec = importlib.util.spec_from_file_location("release_check", Path(__file__).with_name("check-release.py"))
        release = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(release)
        with tempfile.TemporaryDirectory(prefix="studio-inline-code-") as tmp:
            root = Path(tmp)
            (root / "AGENTS.md").write_text("Synthetic instructions\n", encoding="utf-8")
            (root / "docs").mkdir()
            (root / "README.md").write_text("Write `![B](design/b.png)`; see [`AGENTS.md`](AGENTS.md).\n", encoding="utf-8")
            self.assertEqual(release.local_links(root), 1)
            (root / "README.md").write_text("See [`gone`](gone.md).\n", encoding="utf-8")
            with self.assertRaises(AssertionError):
                release.local_links(root)


if __name__ == "__main__":
    unittest.main()
