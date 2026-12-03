"""Retrieve original notices from the exact published upstream release assets."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import tomllib

import desktop_services
import notice_payload

TARGET = 'x86_64-unknown-linux-gnu'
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
    with tarfile.open(archive, 'r:gz') as bundle:
        entries = [entry for entry in bundle if entry.name == member]
        if len(entries) != 1 or not entries[0].isfile() or entries[0].size == 0:
            raise ValueError(f'Missing or invalid published notice: {filename}/{member}')
        with bundle.extractfile(entries[0]) as notice:
            return notice.read()


def core_notice(root, assets):
    tag, revision = core_pin(root)
    require_published(CORE_REPO, tag)
    ref = f'refs/tags/{tag}'
    tags = dict(line.split()[::-1] for line in subprocess.check_output(
        ['git', 'ls-remote', f'https://github.com/{CORE_REPO}', ref, ref + '^{}'],
        text=True).splitlines())
    if tags.get(ref + '^{}', tags.get(ref)) != revision:
        raise ValueError(f'Published Core {tag} does not match the locked revision')
    directory = f'shellboy-{tag}-{TARGET}'
    filename = directory + '.tar.gz'
    subprocess.run(['gh', 'release', 'download', tag, '--repo', CORE_REPO, '--dir', str(assets),
                    '--pattern', 'SHA256SUMS', '--pattern', filename], check=True)
    digest, = [line.split()[0] for line in (assets / 'SHA256SUMS').read_text().splitlines()
               if line.split()[-1] == filename]
    return archive_notice(assets, filename, f'{directory}/{notice_payload.STUDIO}', digest)


def services_notice(root, assets):
    tag = tomllib.loads((root / 'tools/services-pin.toml').read_text())['version']
    require_published(SERVICES_REPO, tag)
    filename = desktop_services.binary_archive(TARGET)
    subprocess.run(['gh', 'release', 'download', tag, '--repo', SERVICES_REPO, '--dir', str(assets),
                    '--pattern', 'SHA256SUMS', '--pattern', filename], check=True)
    pinned = desktop_services.checksums(root / 'tools/services-SHA256SUMS')
    if desktop_services.checksums(assets / 'SHA256SUMS') != pinned:
        raise ValueError('Published Services checksums differ from the Studio pin')
    return archive_notice(assets, filename, notice_payload.STUDIO, pinned[filename])


def main(root, destination):
    with tempfile.TemporaryDirectory() as tmp:
        core, services = Path(tmp) / 'core', Path(tmp) / 'services'
        core.mkdir()
        services.mkdir()
        notices = {notice_payload.CORE: core_notice(root, core),
                   notice_payload.SERVICES: services_notice(root, services)}
        for name, notice in notices.items():
            (destination / name).write_bytes(notice)


if __name__ == '__main__':
    main(Path(__file__).resolve().parents[1], Path(sys.argv[1]))
