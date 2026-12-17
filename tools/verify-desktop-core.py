"""Verify the desktop bundle's official Core pin and, for release, its public tag."""
import argparse
import json
from pathlib import Path
import re
import runpy
import subprocess
import sys


CORE_REPO = "tya5/shellboy"
CORE_REMOTE = f"https://github.com/{CORE_REPO}"


def require_published_core(pin, version, *, run=subprocess.check_output):
    tag = f"v{version}"
    expected = f"Pinned Core {pin} must match the exact commit of a published stable Core vX.Y.Z tag ({tag})"
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag):
        raise ValueError(expected)
    ref = f"refs/tags/{tag}"
    try:
        release = json.loads(run(["gh", "release", "view", tag, "--repo", CORE_REPO,
                                  "--json", "tagName,isDraft,isPrerelease,publishedAt"], text=True))
        if (release.get("tagName") != tag or release.get("isDraft") is not False
                or release.get("isPrerelease") is not False or not release.get("publishedAt")):
            raise ValueError("Core release is not published and stable")
        refs = dict(line.split("\t")[::-1] for line in run(
            ["git", "ls-remote", "--exit-code", "--tags", CORE_REMOTE, ref, ref + "^{}"],
            text=True).splitlines())
        resolved = refs.get(ref + "^{}", refs.get(ref))
        if ref not in refs or resolved != pin:
            raise ValueError(f"Core tag resolves to {resolved}, not {pin}")
    except (subprocess.CalledProcessError, OSError, ValueError) as error:
        raise ValueError(f"{expected}: {error}") from error
    return tag


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--owner", type=Path, required=True)
    parser.add_argument("--release", action="store_true")
    parser.add_argument("--binary-version", type=Path)
    parser.add_argument("--core-assets", type=Path,
                        help="directory with the downloaded Core release asset and SHA256SUMS (requires --release and --target)")
    parser.add_argument("--target")
    args = parser.parse_args()
    root = Path.cwd()
    verifier = runpy.run_path(str(root / "tools/exact-owner.py"))
    info = verifier["verify"](root, args.owner, args.binary_version)
    if args.release:
        require_published_core(info["owner_commit"], info["package_version"])
    if args.core_assets is not None:
        if not args.release or not args.target:
            parser.error("--core-assets requires --release and --target")
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import core_release
        core_release.verify_checksum(args.core_assets, "v" + info["package_version"], args.target)
    print(json.dumps(info, sort_keys=True))


if __name__ == "__main__":
    main()
