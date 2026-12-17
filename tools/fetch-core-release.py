"""Download the published Core release asset for a target, verify it against Core's SHA256SUMS and unpack it."""
import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import core_release


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True)
    parser.add_argument("--out", type=Path, required=True, help="install root; the executable lands in <out>/bin")
    parser.add_argument("--assets", type=Path, required=True, help="directory that keeps the downloaded asset and SHA256SUMS")
    args = parser.parse_args()
    try:
        binary = core_release.fetch(Path.cwd(), args.target, args.out, args.assets)
    except Exception as error:
        raise SystemExit(f"Core release asset unavailable: {error}")
    print(binary)


if __name__ == "__main__":
    main()
