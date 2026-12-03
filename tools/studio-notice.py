"""Render Studio's release notice from reviewed Rust and shipped npm material."""
from collections import defaultdict
from html import escape
import json
from pathlib import Path
import sys
import tomllib

from rust_notice import collect, reviewed_text
import notice_payload

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / 'tools/notice-sources'


def web_sections(inventory, web, reviewed, accepted):
    locked = json.loads((web / 'package-lock.json').read_bytes())['packages']
    grouped = defaultdict(list)
    if not inventory:
        raise ValueError('Empty bundled web inventory')
    for path in sorted(set(inventory)):
        name = path.rsplit('node_modules/', 1)[1]
        expected = locked[path]
        root = web / path
        installed = json.loads((root / 'package.json').read_bytes())
        version = expected['version']
        license = expected['license']
        identity = f'{name} {version}'
        if (installed['name'], installed['version'], installed['license']) != (name, version, license):
            raise ValueError(f'Installed package differs from npm lock: {identity}')
        row = reviewed[identity]
        if license not in accepted or license != row['license'] or expected['integrity'] != row['integrity']:
            raise ValueError(f'Unreviewed web notice source or license: {identity}')
        source = root / row['package_file'] if 'package_file' in row else SOURCES / row['upstream_file']
        text = reviewed_text(source, row['sha256'])
        if 'upstream_url' in row:
            text = f"Source: {row['upstream_url']}\n\n{text}"
        grouped[license, text].append(identity)
    return [(f'npm: {license}', tuple(sorted(names)), text) for (license, text), names in grouped.items()]


def render(rust_report, locked_rust, web_inventory, output, sources_dir=SOURCES, web_root=ROOT / 'web'):
    sources = json.loads((sources_dir / 'sources.json').read_bytes())
    reviewed_web = json.loads((sources_dir / 'web.json').read_bytes())
    accepted = tomllib.loads((ROOT / 'about.toml').read_text())['accepted']
    sections = collect(json.loads(rust_report.read_bytes()), sources, json.loads(locked_rust.read_bytes()))
    sections.extend(web_sections(json.loads(web_inventory.read_bytes()), web_root, reviewed_web, accepted))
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
