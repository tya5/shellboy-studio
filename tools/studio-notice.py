"""Render Studio's release notice and package list from reviewed Rust and the npm packages the web bundle ships."""
from base64 import b64encode
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256, sha512
from html import escape
from io import BytesIO
import json
import re
from pathlib import Path
import sys
import tarfile
import tomllib
from urllib.request import urlopen

from rust_notice import collect, reviewed_text
import notice_packages
import notice_payload

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / 'tools/notice-sources'


def npm_evidence(path, expected, reviewed, accepted, sources_dir):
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
        else:
            text = reviewed_text(sources_dir / row['upstream_file'], row['sha256'])
            text = f"Source: {row['upstream_url']}\n\n{text}"
    if not text.strip():
        raise ValueError(f'Empty npm notice: {identity}')
    return license, text, identity


def lock_key(locked, path):
    """The lock entry a bundled path belongs to: the innermost `node_modules/<name>` holding it."""
    head, sep, rest = path.rpartition('node_modules/')
    parts = rest.split('/')
    key = head + sep + '/'.join(parts[:2] if parts[0].startswith('@') else parts[:1])
    if key not in locked:
        raise ValueError(f'Bundled module outside the npm lock: {path}')
    return key


def shipped_sources(web_root):
    """Studio's own files the build put in the web bundle, and the Rust sources of the binary."""
    shipped = json.loads((web_root / 'shipped-modules.json').read_bytes())
    files = {web_root / entry.split('?', 1)[0] for entry in shipped['modules'] + shipped['assets']
             if not entry.startswith('\0') and 'node_modules/' not in entry}
    return sorted(files | set((web_root.parent / 'src').rglob('*.rs')))


MARKER = re.compile(r'Third-party material: (\S+) (\S+) \(tools/notice-sources/copied\.json\)')


def copied_sections(files, reviewed, sources_dir):
    """Third-party material copied into Studio's own source (Studio #622): each copy names itself with a marker
    line beside the copied code, and each marker has a reviewed notice in `copied.json`. A reviewed entry no
    shipped file names fails, as a marker without one does."""
    found = defaultdict(list)
    for path in files:
        for name, version in MARKER.findall(path.read_text(encoding='utf-8', errors='replace')):
            found[f'{name} {version}'].append(path)
    if set(found) != set(reviewed):
        raise ValueError(f'Copied material and its reviewed notices differ: {sorted(set(found) ^ set(reviewed))}')
    sections = []
    for identity, row in sorted(reviewed.items()):
        text = reviewed_text(sources_dir / row['upstream_file'], row['sha256'])
        sections.append(('Upstream notice', tuple((identity, license) for license in sorted(row['licenses'])),
                         f"Source: {row['upstream_url']}\n\n{text}"))
    return sections


def shipped_web_packages(web, locked):
    """Lock entries of every module and asset source the release build put in `dist` (Studio #622).

    `web/shipped-modules.json` is the bundler's own list, written by the same `vite build` that made the shipped
    `dist`. A tool's virtual helper module (`\\0vite/...`) is that tool's package, so it counts as shipped.
    Any other path must be a file of Studio's own web source."""
    shipped = json.loads((web / 'shipped-modules.json').read_bytes())
    keys = set()
    for entry in shipped['modules'] + shipped['assets']:
        path = entry.split('?', 1)[0]
        if path.startswith('\0'):
            name = path[1:].split('/')
            keys.add(lock_key(locked, 'node_modules/' + '/'.join(name[:2] if name[0].startswith('@') else name[:1])))
        elif 'node_modules/' in path:
            keys.add(lock_key(locked, path))
        elif path.startswith(('/', '../')) or '/../' in path or not (web / path).is_file():
            raise ValueError(f'Bundled module is neither a locked package nor Studio source: {entry}')
    if not keys:
        raise ValueError('The web bundle names no npm package')
    return sorted(keys)


def web_sections(web, reviewed, accepted, sources_dir):
    locked = json.loads((web / 'package-lock.json').read_bytes())['packages']
    shipped = shipped_web_packages(web, locked)
    names = {f"{path.rsplit('node_modules/', 1)[1]} {locked[path]['version']}" for path in shipped}
    if set(reviewed) - names:
        raise ValueError(f'Reviewed web notice sources for packages the bundle does not ship: {sorted(set(reviewed) - names)}')
    grouped = defaultdict(set)
    with ThreadPoolExecutor(max_workers=4) as workers:
        results = workers.map(lambda path: npm_evidence(path, locked[path], reviewed, accepted, sources_dir), shipped)
        for license, text, identity in results:
            grouped[license, text].add((identity, license))
    return [(license, tuple(sorted(names)), text) for (license, text), names in grouped.items()]


def packages(sections, part):
    """One package list row per package, from the same sections the notice prints."""
    licenses, texts = defaultdict(set), defaultdict(list)
    for _, used_by, text in sections:
        for identity, license in used_by:
            licenses[identity].add(license)
            if text not in texts[identity]:
                texts[identity].append(text)
    return [notice_packages.row(*identity.rsplit(' ', 1), licenses[identity], texts[identity], part)
            for identity in sorted(licenses)]


def render(rust_report, locked_rust, output, sources_dir=SOURCES, web_root=ROOT / 'web'):
    sources = json.loads((sources_dir / 'sources.json').read_bytes())
    reviewed_web = json.loads((sources_dir / 'web.json').read_bytes())
    accepted = tomllib.loads((ROOT / 'about.toml').read_text())['accepted']
    rust = collect(json.loads(rust_report.read_bytes()), sources, json.loads(locked_rust.read_bytes()))
    web = web_sections(web_root, reviewed_web, accepted, sources_dir)
    copied = copied_sections(shipped_sources(web_root), json.loads((sources_dir / 'copied.json').read_bytes()), sources_dir)
    # A crate and an npm package of the same name and version stay two rows.
    rows = packages(rust, 'Studio') + packages(web, 'Studio') + packages(copied, 'Studio')
    kinds = Counter(license for item in rows for license in item['license'].split(' AND '))
    html = ['<!doctype html>', '<html lang="en">', '<meta charset="utf-8">',
            '<title>Shellboy Studio third-party notices</title>', '<h1>Shellboy Studio third-party notices</h1>',
            '<table><thead><tr><th>License</th><th>Packages</th></tr></thead><tbody>',
            *(f'<tr><td>{escape(kind)}</td><td>{count}</td></tr>' for kind, count in sorted(kinds.items())),
            f'</tbody><tfoot><tr><td>All packages</td><td>{len(rows)}</td></tr></tfoot></table>',
            f'<p>Every package with its version, license, copyright and part: <a href="{notice_packages.FILE}">'
            f'{notice_packages.FILE}</a>.</p>',
            f'<p>Bundled binaries: <a href="{notice_payload.CORE}">Core notices</a> and '
            f'<a href="{notice_payload.SERVICES}">Services notices</a>.</p>',
            '<p>The SQLite engine bundled by libsqlite3-sys is in the public domain.</p>']
    by_kind = defaultdict(list)
    for kind, used_by, text in rust + web + copied:
        by_kind[kind].append((tuple(sorted({identity for identity, _ in used_by})), text))
    for kind in sorted(by_kind):
        html.append(f'<section><h2>{escape(kind)}</h2>')
        for names, text in sorted(by_kind[kind]):
            html.extend(('<ul>', *(f'<li>{escape(name)}</li>' for name in names), f'</ul><pre>{escape(text)}</pre>'))
        html.append('</section>')
    output.write_bytes(('\n'.join(html + ['</html>', ''])).encode())
    output.with_name(notice_packages.FILE).write_bytes(notice_packages.render(rows))


if __name__ == '__main__':
    render(*(Path(arg) for arg in sys.argv[1:]))
