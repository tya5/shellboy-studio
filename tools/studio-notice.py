"""Render Studio's release notice from reviewed Rust and locked production npm packages."""
from base64 import b64encode
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256, sha512
from html import escape
from io import BytesIO
import json
from pathlib import Path
import sys
import tarfile
import tomllib
from urllib.request import urlopen

from rust_notice import collect, reviewed_text
import notice_payload

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / 'tools/notice-sources'


def npm_evidence(path, expected, reviewed, accepted, sources_dir, templates):
    name = path.rsplit('node_modules/', 1)[1]
    version, license = expected['version'], expected['license']
    identity = f'{name} {version}'
    row = reviewed.get(identity)
    if (not row or (license not in accepted and row.get('license_exception') is not True)
            or license != row['license'] or expected['integrity'] != row['integrity']):
        raise ValueError(f'Unreviewed web notice source or license: {identity}')

    # Optional platform packages are often absent from node_modules on this host.
    with urlopen(expected['resolved'], timeout=30) as response:
        payload = response.read()
    actual = 'sha512-' + b64encode(sha512(payload).digest()).decode('ascii')
    if actual != expected['integrity']:
        raise ValueError(f'Npm archive differs from locked integrity: {identity}')
    with tarfile.open(fileobj=BytesIO(payload), mode='r:gz') as archive:
        members = archive.getmembers()
        metadata, = (member for member in members
                     if member.isfile() and member.name.count('/') == 1 and member.name.endswith('/package.json'))
        published = json.load(archive.extractfile(metadata))
        if (published['name'], published['version'], published['license']) != (name, version, license):
            raise ValueError(f'Published package differs from npm lock: {identity}')
        if 'package_files' in row:
            prefix = metadata.name.rsplit('/', 1)[0]
            texts = []
            for file, digest in row['package_files'].items():
                member, = (member for member in members if member.name == f'{prefix}/{file}' and member.isfile())
                data = archive.extractfile(member).read()
                if not data or sha256(data).hexdigest() != digest:
                    raise ValueError(f'Npm notice differs from reviewed bytes: {identity}, {file}')
                texts.append(data.decode('utf-8'))
            text = '\n\n'.join(texts)
        elif row.get('template') == 'standard-MIT.txt' and license == 'MIT':
            template = row['template']
            text = reviewed_text(sources_dir / template, templates[template]['sha256'])
            text = text.replace('the crate', 'the package')
        else:
            text = reviewed_text(sources_dir / row['upstream_file'], row['sha256'])
            text = f"Source: {row['upstream_url']}\n\n{text}"
    if not text.strip():
        raise ValueError(f'Empty npm notice: {identity}')
    return license, text, identity


def web_sections(web, reviewed, accepted, sources_dir, templates):
    locked = json.loads((web / 'package-lock.json').read_bytes())['packages']
    grouped = defaultdict(set)
    with ThreadPoolExecutor(max_workers=4) as workers:
        results = workers.map(lambda entry: npm_evidence(*entry, reviewed, accepted, sources_dir, templates),
                              ((path, expected) for path, expected in sorted(locked.items()) if path and expected.get('dev') is not True))
        for license, text, identity in results:
            grouped[license, text].add(identity)
    return [(f'npm: {license}', tuple(sorted(names)), text) for (license, text), names in grouped.items()]


def render(rust_report, locked_rust, output, sources_dir=SOURCES, web_root=ROOT / 'web'):
    sources = json.loads((sources_dir / 'sources.json').read_bytes())
    reviewed_web = json.loads((sources_dir / 'web.json').read_bytes())
    accepted = tomllib.loads((ROOT / 'about.toml').read_text())['accepted']
    sections = collect(json.loads(rust_report.read_bytes()), sources, json.loads(locked_rust.read_bytes()))
    sections.extend(web_sections(web_root, reviewed_web, accepted, sources_dir, sources['templates']))
    html = ['<!doctype html>', '<html lang="en">', '<meta charset="utf-8">',
            '<title>Shellboy Studio third-party notices</title>', '<h1>Shellboy Studio third-party notices</h1>',
            f'<p>Bundled binaries: <a href="{notice_payload.CORE}">Core notices</a> and '
            f'<a href="{notice_payload.SERVICES}">Services notices</a>.</p>',
            '<p>The SQLite engine bundled by libsqlite3-sys is in the public domain.</p>']
    for heading, packages, text in sorted(sections):
        html.extend((f'<section><h2>{escape(heading)}</h2><ul>',
                     *(f'<li>{escape(package)}</li>' for package in packages),
                     f'</ul><pre>{escape(text)}</pre></section>'))
    output.write_bytes(('\n'.join(html + ['</html>', ''])).encode())


if __name__ == '__main__':
    render(*(Path(arg) for arg in sys.argv[1:]))
