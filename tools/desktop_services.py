"""Fetch and verify the pinned services payload at package build time only."""
import argparse
import hashlib
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tarfile
import tempfile
import tomllib

ROOT = Path(__file__).resolve().parents[1]
TARGETS = ('aarch64-apple-darwin', 'x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu')
RECIPES = 'shellboy-services-recipes.tar.gz'
BINS = ('shellboy-cgi', 'shellboy-login', 'shellboy-mcp', 'shellboy-team', 'shellboy-trigger')


def binary_names(target):
    suffix = '.exe' if target == 'x86_64-pc-windows-msvc' else ''
    return {name + suffix for name in BINS}


def binary_archive(target):
    return f'shellboy-services-{target}.tar.gz'


def checksums(path):
    result = {}
    for line in path.read_text(encoding='ascii').splitlines():
        digest, name = line.split()
        if not re.fullmatch(r'[0-9a-f]{64}', digest) or name in result:
            raise ValueError(f'invalid services checksum entry: {name}')
        result[name] = digest
    if result.keys() != {RECIPES, *(binary_archive(target) for target in TARGETS)}:
        raise ValueError('incomplete or unexpected services release asset set')
    return result


def extract(archive, destination, names=None):
    files = set()
    with tarfile.open(archive, 'r:gz') as tar:
        for item in tar:
            path = PurePosixPath(item.name)
            if path.is_absolute() or '..' in path.parts or any(
                ':' in part or '\\' in part for part in path.parts
            ):
                raise ValueError(f'unsafe services archive path: {item.name}')
            if item.isdir():
                continue
            if not item.isfile():
                raise ValueError(f'non-regular services archive entry: {item.name}')
            name = path.as_posix()
            if names is not None:
                keep = name in names or name == 'LICENSE'
            else:
                keep = name == 'LICENSE' or path.parts[:1] == ('recipes',)
            if not keep:
                if names is not None:
                    raise ValueError(f'unexpected services binary archive entry: {name}')
                continue
            target = destination.joinpath(*path.parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as output, tar.extractfile(item) as source:
                shutil.copyfileobj(source, output)
            target.chmod(0o755 if names is not None and name in names else item.mode & 0o755)
            files.add(name)
    if names is not None and files != names | {'LICENSE'}:
        raise ValueError('missing services binaries or license')
    if names is None and ('LICENSE' not in files or not any(n.endswith('/SKILL.md') for n in files)):
        raise ValueError('missing services recipes or license')


def stage(assets, target, destination, lock):
    pinned = checksums(lock)
    if checksums(assets / 'SHA256SUMS') != pinned:
        raise ValueError('services release SHA256SUMS differs from Studio pin')
    binary = binary_archive(target)
    for name in (binary, RECIPES):
        with (assets / name).open('rb') as archive:
            if hashlib.file_digest(archive, 'sha256').hexdigest() != pinned[name]:
                raise ValueError(f'services checksum mismatch: {name}')
    extract(assets / binary, destination / 'bin', binary_names(target))
    extract(assets / RECIPES, destination)


def fetch(target, destination):
    pin = tomllib.loads((ROOT / 'tools/services-pin.toml').read_text(encoding='ascii'))
    version = pin['version']
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+', version):
        raise ValueError('expected a stable shellboy-services release tag')
    with tempfile.TemporaryDirectory(prefix='studio-services-') as tmp:
        assets = Path(tmp)
        subprocess.run(['gh', 'release', 'download', version, '--repo', 'tya5/shellboy-services',
                        '--dir', tmp, '--pattern', 'SHA256SUMS', '--pattern', RECIPES,
                        '--pattern', binary_archive(target)], check=True)
        stage(assets, target, destination, ROOT / 'tools/services-SHA256SUMS')


def package_entries(payload, target, bin_prefix, resource_prefix):
    """Put tools beside Core so the existing supervised-owner PATH finds them."""
    entries = {bin_prefix + name: payload / 'bin' / name for name in sorted(binary_names(target))}
    entries[resource_prefix + 'shellboy-services-LICENSE'] = payload / 'LICENSE'
    for path in sorted((payload / 'recipes').rglob('*')):
        if path.is_file():
            entries[resource_prefix + path.relative_to(payload).as_posix()] = path
    return entries


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target', choices=TARGETS)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    fetch(args.target, args.destination)
