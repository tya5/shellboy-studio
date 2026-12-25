"""Stage Services from a checksummed release or an exact main revision."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tarfile
import tempfile
import tomllib

import notice_packages
import notice_payload

ROOT = Path(__file__).resolve().parents[1]
TARGETS = ('aarch64-apple-darwin', 'x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu')
RECIPES = 'shellboy-services-recipes.tar.gz'
NOTICE = 'THIRD-PARTY-NOTICES.html'
# The notice and the package list beside it (Services #109): checked here, read from the published assets.
NOTICES = (NOTICE, notice_packages.FILE)
REPO = 'tya5/shellboy-services'
REMOTE = f'https://github.com/{REPO}'
CARGO = ('cargo', '+1.99.1')


def is_tool(name, target):
    suffix = r'\.exe' if target == 'x86_64-pc-windows-msvc' else ''
    return re.fullmatch(r'shellboy-[a-z0-9]+(?:-[a-z0-9]+)*' + suffix, name) is not None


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


def extract(archive, destination, target=None):
    files = set()
    notices_seen = set()
    with tarfile.open(archive, 'r:gz') as tar:
        for item in tar:
            path = PurePosixPath(item.name)
            if path.is_absolute() or '..' in path.parts or any(
                ':' in part or '\\' in part for part in path.parts
            ):
                raise ValueError(f'unsafe services archive path: {item.name}')
            name = path.as_posix()
            if name in NOTICES:
                if name in notices_seen or not item.isfile() or item.size == 0:
                    raise ValueError(f'invalid services notice member: {item.name}')
                notices_seen.add(name)
                continue  # Release notices are obtained independently from published assets.
            if item.isdir():
                continue
            if not item.isfile():
                raise ValueError(f'non-regular services archive entry: {item.name}')
            tool = target is not None and is_tool(name, target)
            if target is not None:
                if not tool and name != 'LICENSE':
                    raise ValueError(f'unexpected services binary archive entry: {name}')
            elif name != 'LICENSE' and path.parts[:1] not in (('recipes',), ('docs',)):
                continue
            if tool and not item.mode & 0o111 and target != 'x86_64-pc-windows-msvc':
                raise ValueError(f'non-executable services binary archive entry: {name}')
            output_path = destination.joinpath(*path.parts)
            output_path.parent.mkdir(parents=True, exist_ok=True)
            with output_path.open('xb') as output, tar.extractfile(item) as source:
                shutil.copyfileobj(source, output)
            output_path.chmod(0o755 if tool else item.mode & 0o755)
            files.add(name)
    if 'LICENSE' not in files:
        raise ValueError('missing services license')
    if target is not None and not any(is_tool(name, target) for name in files):
        raise ValueError('missing services binaries')
    if target is None and not any(n.startswith('recipes/') and n.endswith('/SKILL.md') for n in files):
        raise ValueError('missing services recipes')


def stage(assets, target, destination, lock):
    pinned = checksums(lock)
    if checksums(assets / 'SHA256SUMS') != pinned:
        raise ValueError('services release SHA256SUMS differs from Studio pin')
    binary = binary_archive(target)
    for name in (binary, RECIPES):
        with (assets / name).open('rb') as archive:
            if hashlib.file_digest(archive, 'sha256').hexdigest() != pinned[name]:
                raise ValueError(f'services checksum mismatch: {name}')
    extract(assets / binary, destination / 'bin', target)
    extract(assets / RECIPES, destination)


def read_pin(root=ROOT):
    pin = tomllib.loads((root / 'tools/services-pin.toml').read_text(encoding='ascii'))
    if set(pin) == {'version'} and isinstance(pin['version'], str) and re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+', pin['version']):
        return 'version', pin['version']
    if set(pin) == {'revision'} and isinstance(pin['revision'], str) and re.fullmatch(r'[0-9a-f]{40}', pin['revision']):
        return 'revision', pin['revision']
    raise ValueError('Services pin must select exactly one stable version tag or full lowercase main revision')


def released_tag(pin):
    kind, value = pin
    if kind != 'version':
        raise ValueError(f'Services pin {value} is not a release tag; expected a published stable vMAJOR.MINOR.PATCH tag')
    return value


def require_published_tag(pin):
    tag = released_tag(pin)
    expected = {'isDraft': False, 'isPrerelease': False, 'tagName': tag}
    result = subprocess.check_output(['gh', 'release', 'view', tag, '--repo', REPO,
                                      '--json', ','.join(expected)])
    if json.loads(result) != expected:
        raise ValueError(f'Not a published stable Services release: {tag}')
    return tag


def fetch_release(version, target, destination):
    with tempfile.TemporaryDirectory(prefix='studio-services-') as tmp:
        assets = Path(tmp)
        subprocess.run(['gh', 'release', 'download', version, '--repo', REPO,
                        '--dir', tmp, '--pattern', 'SHA256SUMS', '--pattern', RECIPES,
                        '--pattern', binary_archive(target)], check=True)
        stage(assets, target, destination, ROOT / 'tools/services-SHA256SUMS')


def checkout_main(source, revision):
    def git(*args):
        subprocess.run(['git', '-C', str(source), *args], check=True)

    git('init', '--quiet')
    git('fetch', '--no-tags', REMOTE, 'refs/heads/main:refs/remotes/services/main')
    try:
        git('merge-base', '--is-ancestor', revision, 'refs/remotes/services/main')
    except subprocess.CalledProcessError as error:
        raise ValueError(f'Services pin {revision} is not a commit on official Services main') from error
    git('checkout', '--detach', revision)
    if subprocess.check_output(['git', '-C', str(source), 'rev-parse', 'HEAD'], text=True).strip() != revision:
        raise ValueError('Checked-out Services source does not match the pin')


def stage_source(source, build, target, destination):
    args = [*CARGO, 'metadata', '--locked', '--no-deps', '--format-version', '1']
    metadata = json.loads(subprocess.check_output(args, cwd=source))
    suffix = '.exe' if target.endswith('-windows-msvc') else ''
    bins = sorted({item['name'] + suffix for package in metadata['packages']
                   for item in package['targets'] if 'bin' in item['kind']})
    if not bins or not all(is_tool(name, target) for name in bins):
        raise ValueError('Unexpected Services binaries in pinned source')
    subprocess.run([*CARGO, 'build', '--locked', '--release', '--bins', '--target', target,
                    '--target-dir', str(build)], cwd=source, check=True)
    (destination / 'bin').mkdir(parents=True)
    for name in bins:
        shutil.copy2(build / target / 'release' / name, destination / 'bin' / name)
    shutil.copyfile(source / 'LICENSE', destination / 'LICENSE')
    for folder in ('recipes', 'docs'):
        shutil.copytree(source / folder, destination / folder)


def source_notice_path(directory, revision):
    return directory / revision / notice_payload.SERVICES


def generate_source_notice(directory):
    kind, revision = read_pin()
    if kind == 'version':
        return
    notice = source_notice_path(directory.resolve(), revision)
    notice.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='studio-services-') as tmp:
        source = Path(tmp)
        checkout_main(source, revision)
        subprocess.run(['sh', 'scripts/generate-third-party-notices.sh', str(notice)],
                       cwd=source, check=True)
    if not notice.is_file() or notice.stat().st_size == 0:
        raise ValueError('Missing producer notice from pinned Services source')


def copy_source_notice(directory, notices, revision):
    notice = source_notice_path(directory, revision)
    if not notice.is_file() or notice.stat().st_size == 0:
        raise ValueError(f'Missing producer notice for exact Services revision {revision}')
    shutil.copyfile(notice, notices / notice_payload.SERVICES)


def fetch(target, destination, *, release=False, notices=None, source_notices=None):
    pin = read_pin()
    if release or pin[0] == 'version':
        fetch_release(released_tag(pin), target, destination)
        return
    if notices is None or source_notices is None:
        raise ValueError('Source Services staging requires produced HTML and a package notices directory')
    copy_source_notice(source_notices, notices, pin[1])
    with tempfile.TemporaryDirectory(prefix='studio-services-') as tmp:
        source = Path(tmp) / 'source'
        source.mkdir()
        checkout_main(source, pin[1])
        stage_source(source, Path(tmp) / 'target', target, destination)



def picker_name(target):
    return 'shellboy-path-picker.exe' if target.endswith('-windows-msvc') else 'shellboy-path-picker'


def stage_picker(target, destination, *, release=False):
    kind, value = read_pin()
    name = picker_name(target)
    with tempfile.TemporaryDirectory(prefix='studio-picker-') as tmp:
        root = Path(tmp)
        if release or kind == 'version':
            fetch_release(released_tag((kind, value)), target, root / 'payload')
            binary = root / 'payload' / 'bin' / name
            license_file = root / 'payload' / 'LICENSE'
        else:
            source = root / 'source'
            source.mkdir()
            checkout_main(source, value)
            subprocess.run([*CARGO, 'build', '--locked', '--bin', 'shellboy-path-picker',
                            '--target', target, '--target-dir', str(root / 'target')], cwd=source, check=True)
            binary = root / 'target' / target / 'debug' / name
            license_file = source / 'LICENSE'
        destination.mkdir(parents=True, exist_ok=True)
        shutil.copy2(binary, destination / name)
        if release:
            shutil.copyfile(license_file, destination / 'shellboy-services-LICENSE')

def verify_pin(workdir):
    kind, value = read_pin()
    if kind == 'version':
        for target in TARGETS:
            fetch_release(value, target, workdir / target)
    else:
        with tempfile.TemporaryDirectory(prefix='studio-services-') as source:
            checkout_main(Path(source), value)


def package_entries(payload, target, bin_prefix, resource_prefix):
    """Put tools beside Core so the existing supervised-owner PATH finds them."""
    entries = {bin_prefix + path.name: path for path in sorted((payload / 'bin').iterdir())
               if is_tool(path.name, target)}
    picker = picker_name(target)
    staged_picker = entries.get(bin_prefix + picker)
    if staged_picker is None or not staged_picker.is_file():
        raise ValueError(f'services bundle is missing required tool: {picker}')
    entries[resource_prefix + 'shellboy-services-LICENSE'] = payload / 'LICENSE'
    for folder in ('recipes', 'docs'):
        for path in sorted((payload / folder).rglob('*')):
            if path.is_file():
                entries[resource_prefix + path.relative_to(payload).as_posix()] = path
    return entries


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target', choices=TARGETS, nargs='?')
    parser.add_argument('destination', type=Path, nargs='?')
    parser.add_argument('--picker-only', action='store_true')
    parser.add_argument('--release', action='store_true')
    parser.add_argument('--notices', type=Path)
    parser.add_argument('--source-notices', type=Path)
    operations = parser.add_mutually_exclusive_group()
    operations.add_argument('--generate-source-notice', type=Path, metavar='WORKDIR')
    operations.add_argument('--verify-pin', type=Path, metavar='WORKDIR')
    operations.add_argument('--print-pin-kind', action='store_true')
    args = parser.parse_args()
    if args.generate_source_notice is not None or args.verify_pin is not None or args.print_pin_kind:
        if args.target or args.destination or args.release or args.notices or args.source_notices or args.picker_only:
            parser.error('pin operations cannot be combined with staging options')
        if args.generate_source_notice is not None:
            generate_source_notice(args.generate_source_notice)
        elif args.verify_pin is not None:
            verify_pin(args.verify_pin)
        else:
            print(f'kind={read_pin()[0]}')
    else:
        if args.target is None or args.destination is None:
            parser.error('staging requires a target and destination')
        if args.picker_only:
            stage_picker(args.target, args.destination, release=args.release)
        else:
            fetch(args.target, args.destination, release=args.release, notices=args.notices, source_notices=args.source_notices)
