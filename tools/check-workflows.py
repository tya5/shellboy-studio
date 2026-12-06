"""Release preflight: validate GitHub workflows with explicitly provisioned actionlint."""
import argparse
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
ACTIONLINT_VERSION = "1.7.12"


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
    parser.add_argument("--actionlint", required=True, type=Path, help=f"path to provisioned actionlint {ACTIONLINT_VERSION}")
    args = parser.parse_args()
    try:
        check_workflows(args.actionlint)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Workflow validation failed: {error}\n")


if __name__ == "__main__":
    main()
