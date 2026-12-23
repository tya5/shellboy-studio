"""Owner-free test fixtures for packaging evidence."""
from copy import deepcopy
import json
import os
import subprocess
import sys
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

P = runpy.run_path(str(Path(__file__).with_name("packaging-proof.py")))
SHA = "a" * 40
PASS = {"status": "completed", "conclusion": "success"}
REPO = "tya5/shellboy-studio"


class DraftReleaseTests(unittest.TestCase):
    def test_draft_requires_verified_bundle_tags_and_ready_tagged_notes(self):
        workflow = Path(__file__).resolve().parents[1] / "workflows" / "release.yml"
        draft = workflow.read_text().split("      - name: Create a draft release", 1)[1]
        script = "\n".join(line[10:] for line in draft.split("        run: |\n", 1)[1].splitlines())
        # System32's bash.exe is the WSL launcher, not the release workflow's Git Bash.
        bash = (Path(os.environ["ProgramFiles"]) / "Git" / "bin" / "bash.exe"
                if sys.platform == "win32" else Path("/bin/bash"))
        self.assertTrue(bash.is_file(), f"Release test requires Bash at {bash}")
        stub = r'''gh() {
          touch gh-called
          test "$1 $2 $3" = 'release create v0.9.1' || return 1
          shift 3
          local is_draft= verify_tag= body_file=
          while (( $# )); do
            case "$1" in
              --draft) is_draft=1 ;;
              --verify-tag) verify_tag=1 ;;
              --notes-file) shift; body_file=$1 ;;
              --notes-file=*) body_file=${1#*=} ;;
            esac
            shift
          done
          test "$is_draft$verify_tag" = 11 && cat "$body_file" > captured-body
        }
        '''
        approved = "# Release v0.9.1\n\n$(not a command) and `Markdown`\n\n### Examples\n\nDraft: ordinary feature copy."
        relative = "development/third-party-notices.md"
        approved += f"\n\n[Notices]({relative})\n[Licenses]({relative})\n"
        cases = [
            ("", "v0.5.1", approved, "Missing verified Core tag"),
            ("v0.23.0", "", approved, "Missing verified Services tag"),
            ("v0.23.0", "v0.5.1", None, "is missing from verified tag"),
            ("v0.23.0", "v0.5.1", " \n", "is empty at tag"),
            ("v0.23.0", "v0.5.1", "# Notes\n\n[Japanese](#japanese)\n\n## English\n\nDraft. Pins not confirmed.\n", "held draft"),
            ("v0.23.0", "v0.5.1", "# Held draft\n", "held draft"),
            ("v0.23.0", "v0.5.1", "<!--\nDraft, not a release candidate.\n-->\n\n" + approved, "held draft"),
            ("v0.23.0", "v0.5.1", approved, None),
        ]
        with tempfile.TemporaryDirectory(prefix="studio-release-body-") as tmp:
            root = Path(tmp)
            source = root / "release-tag"
            source.mkdir()
            notes = source / "docs/release-v0.9.1.md"
            notes.parent.mkdir()
            (root / "dist").mkdir()
            (root / "dist/fixture.zip").touch()

            def git(*args):
                return subprocess.check_output(["git", "-C", source, *args], text=True).strip()

            git("init", "-q")
            for core, services, text, error in cases:
                with self.subTest(error=error):
                    if text is None:
                        notes.unlink(missing_ok=True)
                    else:
                        notes.write_bytes(text.encode())
                    git("add", "-A")
                    git("-c", "user.name=Release Fixture", "-c", "user.email=fixture@example.invalid",
                        "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "Fixture source")
                    env = dict(os.environ, SOURCE_SHA=git("rev-parse", "HEAD"), CORE_TAG=core,
                               SERVICES_TAG=services, RELEASE_TAG="v0.9.1", GITHUB_REPOSITORY=REPO)
                    notes.write_bytes(b"Not from the verified commit.\n")
                    result = subprocess.run([str(bash), "--noprofile", "--norc", "-e", "-c", stub + script],
                                            cwd=root, env=env, capture_output=True, text=True)
                    if error:
                        self.assertNotEqual(result.returncode, 0)
                        self.assertIn(error, result.stderr)
                        self.assertFalse((root / "gh-called").exists())
                    else:
                        self.assertEqual(result.returncode, 0, result.stderr)
                        body = (root / "captured-body").read_bytes()
                        pinned = f"https://github.com/{REPO}/blob/{env['RELEASE_TAG']}/docs/{relative}"
                        for label in ("Notices", "Licenses"):
                            self.assertIn(f"[{label}]({pinned})".encode(), body)
                        self.assertNotIn(f"]({relative})".encode(), body)
                        self.assertNotIn(b"Draft. Built from tag", body)
                        self.assertNotIn(b"Desktop packages checked on real devices: not recorded", body)
                        print("RELEASE_BODY_OK")
                        print("RELEASE_DRAFT_OK")


class ProofTests(unittest.TestCase):
    def setUp(self):
        self.run_record = dict(PASS, id=5, head_sha=SHA, event="workflow_dispatch", run_attempt=1, head_repository={"id": 2})
        self.jobs = [dict(PASS, name=name) for name in sorted(P["CHECKS"] | P["OWNERS"])]
        for job in self.jobs:
            if job["name"] in P["OWNERS"]:
                job["steps"] = [dict(PASS, name=P[key]) for key in ("CORE_STEP", "SUITE_STEP")]

    def proof(self, dispatch_only=True):
        def api(path, key):
            if key == "workflow_runs":
                self.assertIn(f"workflows/ci.yml/runs?head_sha={SHA}", path)
                return [self.run_record]
            self.assertIn(f"runs/5/attempts/{self.run_record['run_attempt']}/jobs", path)
            return self.jobs
        return P["proof"](api, REPO, 2, SHA, dispatch_only=dispatch_only)

    def test_requires_eligible_run(self):
        self.assertEqual(self.proof(), (5, 1))
        original = self.run_record.copy()
        for changes in ({"head_sha": "b" * 40}, {"status": "in_progress"}, {"conclusion": "failure"},
                        {"head_repository": {"id": 3}}, {"event": "pull_request"}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.run_record = original | changes
                self.proof()
        self.run_record = original | {"event": "push"}
        self.assertEqual(self.proof(dispatch_only=False), (5, 1))
        with self.assertRaises(ValueError):
            self.proof()

    def test_a_rerun_counts_only_when_its_own_attempt_is_complete(self):
        self.run_record["run_attempt"] = 3
        self.assertEqual(self.proof(), (5, 3))
        self.jobs[0]["conclusion"] = "cancelled"
        with self.assertRaises(ValueError):
            self.proof()

    def test_requires_every_job_and_core_witness_in_the_same_attempt(self):
        original = deepcopy(self.jobs)
        owner = next(job for job in self.jobs if "steps" in job)
        owner["steps"][0]["conclusion"] = "skipped"
        with self.assertRaises(ValueError):
            self.proof()
        for jobs in (original[1:], original + original[:1], [original[0] | {"status": "queued"}] + original[1:]):
            with self.subTest(jobs=len(jobs)), self.assertRaises(ValueError):
                self.jobs = jobs
                self.proof()

    def test_manifest_and_lock_must_pin_the_same_official_commit(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            remote = "https://github.com/tya5/shellboy"
            (root / "Cargo.toml").write_text(f'[dependencies.shellboy]\ngit = "{remote}"\nrev = "{SHA}"\n')
            for locked in (SHA, "b" * 40):
                (root / "Cargo.lock").write_text(f'[[package]]\nname = "shellboy"\nsource = "git+{remote}?rev={SHA}#{locked}"\n')
                if locked == SHA:
                    self.assertEqual(P["core_pin"](root), SHA)
                else:
                    with self.assertRaises(ValueError):
                        P["core_pin"](root)


class GuardEntryPointTests(unittest.TestCase):
    def test_release_refuses_unpublished_pin_but_candidate_accepts_exact_proof(self):
        pin = SHA
        source_sha = "c" * 40
        core_remote = "https://github.com/tya5/shellboy"
        proof_path = f"repos/{REPO}/actions"
        jobs = [dict(PASS, name=name) for name in sorted(P["CHECKS"] | P["OWNERS"])]
        for job in jobs:
            if job["name"] in P["OWNERS"]:
                job["steps"] = [dict(PASS, name=P[key]) for key in ("CORE_STEP", "SUITE_STEP")]

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            output, summary = root / "output", root / "summary"
            (root / "Cargo.toml").write_text(
                f'[package]\nversion = "4.5.6"\n[dependencies.shellboy]\ngit = "{core_remote}"\nrev = "{pin}"\n')
            (root / "Cargo.lock").write_text(
                f'[[package]]\nname = "shellboy"\nversion = "1.2.3"\nsource = "git+{core_remote}?rev={pin}#{pin}"\n')
            env = dict(GITHUB_EVENT_NAME="push", SOURCE_SHA=source_sha, WORKFLOW_SHA=source_sha,
                       GITHUB_SHA=source_sha, GITHUB_REPOSITORY=REPO, REPOSITORY_ID="2",
                       RELEASE_TAG="v4.5.6", CANDIDATE_VERSION="4.5.6",
                       GITHUB_OUTPUT=str(output), GITHUB_STEP_SUMMARY=str(summary))
            services_pin = root / 'tools/services-pin.toml'
            services_pin.parent.mkdir()
            services_pin.write_text('version = "v0.5.1"\n')
            release_lookups = []
            published = False

            def run(argv, *, text=False):
                if argv == ["git", "-C", tmp, "rev-parse", "HEAD"]:
                    return source_sha + "\n"
                if argv[:3] == ["gh", "release", "view"]:
                    release_lookups.append(argv[3])
                    if "tya5/shellboy-services" in argv:
                        return json.dumps(dict(isDraft=False, isPrerelease=False, tagName="v0.5.1"))
                    self.assertIn("tya5/shellboy", argv)
                    if not published:
                        raise subprocess.CalledProcessError(1, argv)
                    return json.dumps(dict(tagName="v1.2.3", isDraft=False, isPrerelease=False, publishedAt="2026-12-04"))
                if argv[:3] == ["git", "ls-remote", "--exit-code"]:
                    return f"{pin}\trefs/tags/v1.2.3\n"
                if argv == ["gh", "api", "--paginate", "--slurp",
                            f"{proof_path}/workflows/ci.yml/runs?head_sha={source_sha}&status=success&per_page=100"]:
                    run_record = dict(PASS, id=5, head_sha=source_sha, event="workflow_dispatch",
                                      run_attempt=1, head_repository={"id": 2})
                    return json.dumps([{"workflow_runs": [run_record]}])
                if argv == ["gh", "api", "--paginate", "--slurp", f"{proof_path}/runs/5/attempts/1/jobs?per_page=100"]:
                    return json.dumps([{"jobs": jobs}])
                self.fail(f"Unexpected command: {argv!r}")

            with patch.dict(os.environ, env, clear=True), patch.object(subprocess, "check_output", run):
                with patch.object(sys, "argv", ["packaging-proof.py", "--source", tmp]):
                    with self.assertRaises(ValueError):
                        P["main"]()
                self.assertIn("v1.2.3", release_lookups)
                self.assertFalse(output.exists())
                self.assertFalse(summary.exists())

                release_lookups.clear()
                services_revision = 'd' * 40
                services_pin.write_text(f'revision = "{services_revision}"\n')
                with patch.object(sys, "argv", ["packaging-proof.py", "--source", tmp]):
                    with self.assertRaisesRegex(ValueError, services_revision):
                        P["main"]()
                self.assertEqual(release_lookups, [])

                with patch.object(sys, "argv", ["packaging-proof.py", "--source", tmp, "--candidate"]):
                    P["main"]()
                self.assertEqual(release_lookups, [])
                self.assertNotIn("core_tag", dict(line.split("=", 1) for line in output.read_text().splitlines()))

                published = True
                services_pin.write_text('version = "v0.5.1"\n')
                output.unlink()
                with patch.object(sys, "argv", ["packaging-proof.py", "--source", tmp]):
                    P["main"]()
                tags = dict(line.split("=", 1) for line in output.read_text().splitlines())
                self.assertEqual(tags.get("core_tag"), "v1.2.3")
                self.assertEqual(tags.get("services_tag"), "v0.5.1")



class CoreReleaseTests(unittest.TestCase):
    def test_requires_published_release_and_exact_git_tag(self):
        check = runpy.run_path(str(Path(__file__).resolve().parents[2] / "tools/verify-desktop-core.py"))["require_published_core"]
        tag = "v1.2.3"
        ref = f"refs/tags/{tag}"
        released = dict(tagName=tag, isDraft=False, isPrerelease=False, publishedAt="2026-12-04T00:00:00Z")
        for release, refs, good in (
            (released, f"{SHA}\t{ref}\n", True),
            (released, f"{'b'*40}\t{ref}\n{SHA}\t{ref}^{{}}\n", True),
            (released, f"{SHA}\t{ref}\n{'b'*40}\t{ref}^{{}}\n", False),
            (released | {"isDraft": True}, f"{SHA}\t{ref}\n", False),
            (released | {"isPrerelease": True}, f"{SHA}\t{ref}\n", False),
            (released | {"publishedAt": None}, f"{SHA}\t{ref}\n", False),
            (None, f"{SHA}\t{ref}\n", False),
            (released, "", False),
        ):
            def run(argv, *, text):
                if argv[0] == "gh":
                    self.assertIn("tya5/shellboy", argv)
                    if release is None:
                        raise subprocess.CalledProcessError(1, argv)
                    return json.dumps(release)
                self.assertIn("https://github.com/tya5/shellboy", argv)
                self.assertEqual(argv[-2:], [ref, ref + "^{}"])
                return refs

            with self.subTest(release=release, refs=refs):
                if good:
                    self.assertEqual(check(SHA, "1.2.3", run=run), tag)
                else:
                    with self.assertRaises(ValueError):
                        check(SHA, "1.2.3", run=run)


if __name__ == "__main__":
    unittest.main()
