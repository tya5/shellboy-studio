"""Fetch and verify the published Core release asset bundled in release desktop packages."""
import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import tarfile
import tomllib
import zipfile

CORE_REPO = "tya5/shellboy"
# Targets for which Core publishes release archives (Core .github/core-release-targets.json).
CORE_TARGETS = ("aarch64-apple-darwin", "x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu")


def locked_core_tag(root):
    """The Core release tag implied by the locked Core package version."""
    packages = [p for p in tomllib.loads((Path(root) / "Cargo.lock").read_text(encoding="utf-8"))["package"]
                if p["name"] == "shellboy"]
    if len(packages) != 1:
        raise ValueError("expected exactly one locked Core package")
    return "v" + packages[0]["version"]


def asset_name(tag, target):
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag):
        raise ValueError(f"Not a stable Core release tag: {tag}")
    if target not in CORE_TARGETS:
        raise ValueError(f"Core publishes no release asset for target {target}")
    return f"shellboy-{tag}-{target}." + ("zip" if target.endswith("-windows-msvc") else "tar.gz")


def executable(target):
    return "shellboy.exe" if target.endswith("-windows-msvc") else "shellboy"


def require_published(tag, *, run=subprocess.check_output):
    wanted = {"isDraft": False, "isPrerelease": False, "tagName": tag}
    release = json.loads(run(["gh", "release", "view", tag, "--repo", CORE_REPO,
                              "--json", ",".join(wanted)], text=True))
    if release != wanted:
        raise ValueError(f"Core {tag} is not a published stable release")


def download(tag, target, assets, *, run=subprocess.run):
    name = asset_name(tag, target)
    run(["gh", "release", "download", tag, "--repo", CORE_REPO, "--dir", str(assets),
         "--pattern", "SHA256SUMS", "--pattern", name], check=True)
    return name


def verify_checksum(assets, tag, target):
    """Check the downloaded asset against Core's published SHA256SUMS; return the archive path."""
    name = asset_name(tag, target)
    assets = Path(assets)
    sums = assets / "SHA256SUMS"
    archive = assets / name
    if not sums.is_file() or not archive.is_file():
        raise ValueError(f"Missing Core SHA256SUMS or asset {name}")
    digests = [parts[0] for parts in (line.split() for line in sums.read_text(encoding="utf-8").splitlines())
               if len(parts) == 2 and parts[1].lstrip("*") == name]
    if len(digests) != 1 or not re.fullmatch(r"[0-9a-f]{64}", digests[0]):
        raise ValueError(f"SHA256SUMS must list {name} exactly once")
    with archive.open("rb") as handle:
        if hashlib.file_digest(handle, "sha256").hexdigest() != digests[0]:
            raise ValueError(f"Core asset checksum mismatch: {name}")
    return archive


def member_bytes(archive, tag, target):
    member = f"shellboy-{tag}-{target}/{executable(target)}"
    if archive.name.endswith(".zip"):
        with zipfile.ZipFile(archive) as bundle:
            entries = [e for e in bundle.infolist() if e.filename == member]
            if len(entries) != 1 or entries[0].is_dir() or entries[0].file_size == 0:
                raise ValueError(f"Missing or empty {member} in {archive.name}")
            return bundle.read(entries[0])
    with tarfile.open(archive, "r:gz") as bundle:
        entries = [e for e in bundle if e.name == member]
        if len(entries) != 1 or not entries[0].isfile() or entries[0].size == 0:
            raise ValueError(f"Missing or empty {member} in {archive.name}")
        with bundle.extractfile(entries[0]) as handle:
            return handle.read()


def fetch(root, target, out, scratch):
    """Download, verify and unpack the Core executable to out/bin/. Returns the executable path."""
    tag = locked_core_tag(root)
    require_published(tag)
    scratch = Path(scratch)
    scratch.mkdir(parents=True, exist_ok=True)
    download(tag, target, scratch)
    archive = verify_checksum(scratch, tag, target)
    data = member_bytes(archive, tag, target)
    binary = Path(out) / "bin" / executable(target)
    binary.parent.mkdir(parents=True, exist_ok=True)
    binary.write_bytes(data)
    binary.chmod(binary.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return binary
