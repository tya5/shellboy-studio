"""Retrieve original notices from the exact published upstream release assets."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import zipfile

import desktop_services
import notice_packages
import notice_payload

CORE_REPO = 'tya5/shellboy'
SERVICES_REPO = 'tya5/shellboy-services'


def require_published(repo, tag):
    expected = {'isDraft': False, 'isPrerelease': False, 'tagName': tag}
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+', tag):
        raise ValueError(f'Not a stable release tag: {tag}')
    result = subprocess.check_output(['gh', 'release', 'view', tag, '--repo', repo,
                                      '--json', ','.join(expected)])
    if json.loads(result) != expected:
        raise ValueError(f'Not a published stable release: {repo} {tag}')


def core_pin(root):
    revision = tomllib.loads((root / 'Cargo.toml').read_text())['dependencies']['shellboy']['rev']
    package, = [pkg for pkg in tomllib.loads((root / 'Cargo.lock').read_text())['package']
                if pkg['name'] == 'shellboy']
    if package['source'] != f'git+https://github.com/{CORE_REPO}?rev={revision}#{revision}':
        raise ValueError('Core manifest and lock do not select the same revision')
    return 'v' + package['version'], revision


def archive_notice(assets, filename, member, digest):
    archive = assets / filename
    with archive.open('rb') as handle:
        if hashlib.file_digest(handle, 'sha256').hexdigest() != digest:
            raise ValueError(f'Archive checksum mismatch: {filename}')
    if filename.endswith('.zip'):
        with zipfile.ZipFile(archive) as bundle:
            entries = [entry for entry in bundle.infolist() if entry.filename == member]
            if (len(entries) != 1 or entries[0].is_dir() or entries[0].file_size == 0
                    or stat.S_IFMT(entries[0].external_attr >> 16) not in (0, stat.S_IFREG)):
                raise ValueError(f'Missing or invalid published notice: {filename}/{member}')
            return bundle.read(entries[0])
    with tarfile.open(archive, 'r:gz') as bundle:
        entries = [entry for entry in bundle if entry.name == member]
        if len(entries) != 1 or not entries[0].isfile() or entries[0].size == 0:
            raise ValueError(f'Missing or invalid published notice: {filename}/{member}')
        with bundle.extractfile(entries[0]) as notice:
            return notice.read()


def matching_notice(assets, members, digests):
    notices = [archive_notice(assets, name, member, digests[name]) for name, member in members.items()]
    first, *rest = notices
    if any(notice != first for notice in rest):
        raise ValueError('Published notices differ between the required target archives')
    return first


def published_files(assets, members, digests):
    """The notice and the package list beside it (Studio #622), each equal over the target archives."""
    packages = {name: str(PurePosixPath(member).with_name(notice_packages.FILE)) for name, member in members.items()}
    return matching_notice(assets, members, digests), matching_notice(assets, packages, digests)


def download(repo, tag, assets, members):
    args = ['gh', 'release', 'download', tag, '--repo', repo, '--dir', str(assets),
            '--pattern', 'SHA256SUMS']
    for name in members:
        args.extend(['--pattern', name])
    subprocess.run(args, check=True)


def core_notice(root, assets, targets):
    tag, revision = core_pin(root)
    require_published(CORE_REPO, tag)
    ref = f'refs/tags/{tag}'
    tags = dict(line.split()[::-1] for line in subprocess.check_output(
        ['git', 'ls-remote', f'https://github.com/{CORE_REPO}', ref, ref + '^{}'],
        text=True).splitlines())
    if tags.get(ref + '^{}', tags.get(ref)) != revision:
        raise ValueError(f'Published Core {tag} does not match the locked revision')
    members = {}
    for target in targets:
        directory = f'shellboy-{tag}-{target}'
        extension = 'zip' if target.endswith('-windows-msvc') else 'tar.gz'
        members[f'{directory}.{extension}'] = f'{directory}/{notice_payload.STUDIO}'
    download(CORE_REPO, tag, assets, members)
    checksums = (assets / 'SHA256SUMS').read_text().splitlines()
    digests = {}
    for name in members:
        digest, = [digest for digest, asset in map(str.split, checksums) if asset == name]
        digests[name] = digest
    return published_files(assets, members, digests)


def services_notice(root, assets, targets):
    tag = desktop_services.require_published_tag(desktop_services.read_pin(root))
    members = {desktop_services.binary_archive(target): notice_payload.STUDIO for target in targets}
    download(SERVICES_REPO, tag, assets, members)
    pinned = desktop_services.checksums(root / 'tools/services-SHA256SUMS')
    if desktop_services.checksums(assets / 'SHA256SUMS') != pinned:
        raise ValueError('Published Services checksums differ from the Studio pin')
    return published_files(assets, members, pinned)


def main(root, destination):
    recipes = json.loads((root / '.github/studio-release-targets.json').read_bytes())['include']
    targets = sorted({row['target'] for row in recipes if row['archive'] in ('AppImage', 'desktop-zip')})
    with tempfile.TemporaryDirectory() as tmp:
        core, services = Path(tmp) / 'core', Path(tmp) / 'services'
        core.mkdir()
        services.mkdir()
        core_html, core_packages = core_notice(root, core, targets)
        services_html, services_packages = services_notice(root, services, targets)
    # The generator wrote Studio's own rows; the release list adds Core's and Services' (Studio #622).
    packages = destination / notice_packages.FILE
    rows = notice_packages.merge(notice_packages.parse(packages.read_bytes(), 'Studio'),
                                 notice_packages.parse(core_packages, 'Core'),
                                 notice_packages.parse(services_packages, 'Services'))
    (destination / notice_payload.CORE).write_bytes(core_html)
    (destination / notice_payload.SERVICES).write_bytes(services_html)
    packages.write_bytes(notice_packages.render(rows))


if __name__ == '__main__':
    main(Path(__file__).resolve().parents[1], Path(sys.argv[1]))
