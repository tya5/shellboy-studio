"""Owner-free release preparation checks; no dispatch or real Studio/Core binaries."""
import argparse
import ast
import hashlib
import io
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import textwrap
import tomllib
from urllib.parse import unquote, urlsplit
from urllib.request import urlopen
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


ACTIONLINT_VERSION = "1.7.12"
ACTIONLINT_ASSETS = {
    ("Darwin", "arm64"): ("darwin_arm64.tar.gz", "aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f"),
    ("Darwin", "x86_64"): ("darwin_amd64.tar.gz", "5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644"),
    ("Linux", "x86_64"): ("linux_amd64.tar.gz", "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8"),
    ("Windows", "amd64"): ("windows_amd64.zip", "6e7241b51e6817ea6a047693d8e6fed13b31819c9a0dd6c5a726e1592d22f6e9"),
}


def download_actionlint(directory):
    platform_key = (platform.system(), platform.machine().lower())
    if platform_key not in ACTIONLINT_ASSETS:
        raise ValueError(f"No pinned actionlint archive for {platform_key}; supply --actionlint PATH")
    target, expected = ACTIONLINT_ASSETS[platform_key]
    asset = f"actionlint_{ACTIONLINT_VERSION}_{target}"
    url = f"https://github.com/rhysd/actionlint/releases/download/v{ACTIONLINT_VERSION}/{asset}"
    with urlopen(url, timeout=30) as response:
        payload = response.read(20 * 1024 * 1024 + 1)
    if hashlib.sha256(payload).hexdigest() != expected:
        raise ValueError(f"actionlint archive checksum mismatch: {asset}")
    binary = directory / ("actionlint.exe" if target.endswith(".zip") else "actionlint")
    if target.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            binary.write_bytes(archive.read(binary.name))
    else:
        with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as archive:
            member = archive.getmember(binary.name)
            if not member.isfile():
                raise ValueError(f"Expected a regular actionlint binary in {asset}")
            with archive.extractfile(member) as source:
                binary.write_bytes(source.read())
    binary.chmod(0o700)
    return binary


def check_workflows(actionlint):
    actionlint = actionlint.resolve(strict=True)
    version = subprocess.check_output([str(actionlint), "-version"], text=True).splitlines()
    if not version or version[0] != ACTIONLINT_VERSION:
        raise ValueError(f"Expected actionlint {ACTIONLINT_VERSION}, got {version[0] if version else 'no version'}")
    paths = sorted(path for path in (ROOT / ".github/workflows").iterdir() if path.suffix in {".yml", ".yaml"})
    if not paths:
        raise ValueError("No workflow files to check")
    subprocess.run([str(actionlint), "-shellcheck=", "-pyflakes=", *map(str, paths)], cwd=ROOT, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--actionlint", type=Path, help=f"explicit path to actionlint {ACTIONLINT_VERSION}")
    source.add_argument("--download-actionlint", action="store_true", help="use the pinned, checksum-verified parser")
    args = parser.parse_args()
    try:
        with tempfile.TemporaryDirectory(prefix="studio-actionlint-") as tmp:
            check_workflows(args.actionlint if args.actionlint else download_actionlint(Path(tmp)))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Workflow validation failed: {error}\n")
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
