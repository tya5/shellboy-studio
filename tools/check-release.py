"""Owner-free release preparation checks; no dispatch, network or real binaries."""
import ast
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import textwrap
import tomllib
from urllib.parse import unquote, urlsplit
import zipfile

import notice_payload

ROOT = Path(__file__).resolve().parents[1]


def local_links(root):
    checked = 0
    for path in [root / "README.md", root / "AGENTS.md", *sorted((root / "docs").rglob("*.md"))]:
        text = re.sub(r"<!--.*?-->|```.*?```", "", path.read_text(encoding="utf-8"), flags=re.S)
        for link in re.findall(r'!?\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)', text):
            url = urlsplit(link.strip("<>"))
            if url.scheme or url.netloc:
                continue
            target = path.parent / unquote(url.path) if url.path else path
            assert target.exists(), f"Missing local link in {path.relative_to(root)}"
            # File targets are checked, including images; heading fragments are checked below.
            if url.fragment and target.suffix == ".md":
                headings = re.findall(r"^#{1,6}\s+(.+?)\s*#*\s*$", target.read_text(encoding="utf-8"), re.M)
                slugs = {re.sub(r"[^\w\- ]", "", h.lower().replace("`", "")).replace(" ", "-") for h in headings}
                assert unquote(url.fragment) in slugs, f"Missing heading link in {path.relative_to(root)}"
            checked += 1
    return checked


def check_workflows(paths):
    # Job env is evaluated before runner assignment. Step env and action inputs may use runner.
    for path in paths:
        in_job_env = False
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            if not line.startswith("     "):
                in_job_env = re.match(r"^    env\s*:", line) is not None
            if in_job_env and any(re.search(r"\brunner\s*[.\[]", expr, re.I)
                                  for expr in re.findall(r"\$\{\{(.*?)\}\}", line)):
                raise AssertionError(f"{path}:{number}: runner context is not valid in job env")
    if actionlint := shutil.which("actionlint"):
        subprocess.run([actionlint, "-shellcheck=", "-pyflakes=", *map(str, paths)], cwd=ROOT, check=True)


def main():
    check_workflows(sorted((ROOT / ".github/workflows").glob("*.yml")))
    manifest = tomllib.loads((ROOT / "Cargo.toml").read_text(encoding="utf-8"))
    target = next(t for t in manifest["test"] if t["name"] == "real_owner")
    assert target["required-features"] == ["real-owner-tests"]
    assert "real-owner-tests" not in manifest["features"]["default"]
    tests = (ROOT / "tests/real_owner.rs").read_text(encoding="utf-8")
    assert "SKIPPED" not in tests
    ci = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
    candidate = (ROOT / ".github/workflows/candidate.yml").read_text(encoding="utf-8")
    owner = (ROOT / ".github/workflows/exact-owner.yml").read_text(encoding="utf-8")
    assert "uses: ./.github/workflows/exact-owner.yml" in ci
    for workflow in (candidate, (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")):
        assert "needs: guard" in workflow and ".github/scripts/packaging-proof.py" in workflow
        assert "uses: ./.github/workflows/exact-owner.yml" not in workflow
    assert "SHELLBOY_BIN:" in owner and "CORE_REV=$(python3" in owner and "checkout --detach \"$CORE_REV\"" in owner
    assert "tools/exact-owner.py" in owner and "--binary-version" in owner
    assert "actions/cache/restore@v4" in owner and "restore-keys:" not in owner
    assert owner.index("steps.pin.outputs.core") < owner.index("actions/cache/restore@v4")
    assert "if: steps.owner-cache.outputs.cache-hit != 'true'" in owner
    assert "inputs.real_owner" not in ci
    for workflow in (ci, candidate, (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8"), owner):
        for code in re.findall(r"python3? - <<'([A-Z]+)'\n(.*?)\n\s*\1(?:\n|$)", workflow, re.S):
            ast.parse(textwrap.dedent(code[1]))
    subprocess.run([sys.executable, str(ROOT / ".github/scripts/test-packaging-proof.py")], check=True)
    subprocess.run([sys.executable, str(ROOT / "tools/test-exact-owner.py")], check=True)
    subprocess.run([sys.executable, str(ROOT / "tools/test-owner-binary-cache.py")], check=True)
    subprocess.run([sys.executable, str(ROOT / "tools/test-macos-package.py")], check=True)
    if sys.platform == "linux":
        subprocess.run([sys.executable, str(ROOT / "tools/test-linux-package.py")], check=True)

    subprocess.run([sys.executable, str(ROOT / "tools/test-desktop-services.py")], check=True)

    subprocess.run([sys.executable, str(ROOT / "tools/test-studio-notices.py")], check=True)

    print(f"Source local links checked: {local_links(ROOT)}")
    # Exercise the exact packaging program invoked by the workflow, not its display name.
    for target, executable, archive in [
        ("x86_64-pc-windows-msvc", "shellboy-studio.exe", "zip"),
        ("aarch64-apple-darwin", "shellboy-studio", "tar.gz"),
        ("x86_64-unknown-linux-gnu", "shellboy-studio", "tar.gz"),
    ]:
        with tempfile.TemporaryDirectory(prefix="studio-package-fixture-") as tmp:
            root = Path(tmp)
            for name in ("LICENSE", "README.md", "AGENTS.md"):
                shutil.copy2(ROOT / name, root / name)
            shutil.copytree(ROOT / "docs", root / "docs")
            binary = root / "target" / target / "release" / executable
            binary.parent.mkdir(parents=True)
            binary.write_bytes(b"synthetic non-executable fixture\n")
            notices = root / 'notices'
            subprocess.run([sys.executable, str(ROOT / 'tools/test-notice-payload.py'), str(notices)], check=True)
            env = dict(os.environ, NOTICE_DIR=str(notices), RELEASE_TAG="v" + manifest["package"]["version"],
                       RELEASE_TARGET=target, RELEASE_EXECUTABLE=executable, RELEASE_ARCHIVE=archive)
            subprocess.run([sys.executable, str(ROOT / "tools/package-cli-archive.py")],
                           cwd=root, env=env, check=True)
            artifact, = (root / "dist").iterdir()
            unpack = root / "unpack"
            if archive == "zip":
                with zipfile.ZipFile(artifact) as file:
                    file.extractall(unpack)
            else:
                with tarfile.open(artifact) as file:
                    file.extractall(unpack, filter="data")
            stage, = unpack.iterdir()
            assert (stage / executable).read_bytes() == binary.read_bytes()
            assert (stage / "LICENSE").is_file()
            notice_payload.verify(notices, lambda name: (stage / name).read_bytes())
            print(f"Synthetic archive {target}: {local_links(stage)} local links checked")
    print("PASS: preparation only; no real owner, OS binary, hosted CI or release verified")


if __name__ == "__main__":
    main()
