"""The registration list of third-party packages (Studio #622, one contract with Core #751).

One row per package: `package,version,license,copyright,parts`, UTF-8, RFC 4180 with CRLF, sorted by package,
then version. `license` is the SPDX requirements the notice carries a text for, sorted and joined with ` AND `;
`copyright` is the copyright lines of those texts; `parts` is where it ships, in the order Studio, Core, Services.
"""
import csv
import io
import re

FILE = 'THIRD-PARTY-PACKAGES.csv'
HEADER = ('package', 'version', 'license', 'copyright', 'parts')
PARTS = ('Studio', 'Core', 'Services')
# Case-sensitive, so the Unicode text's "COPYRIGHT AND PERMISSION NOTICE" heading is no holder; `(c)` counts only
# with a year, so the Apache-2.0 clause "(c) You must retain ..." is no holder; a line with a year placeholder
# (the Apache-2.0 appendix, blank templates) names nobody.
COPYRIGHT = re.compile(r'^\s*(Copyright\b|©|\([cC]\)\s*\d{4})')
PLACEHOLDER = re.compile(r'[\[<{]\s*(yyyy|year)\s*[\]>}]', re.IGNORECASE)


def copyright_lines(texts):
    """The copyright lines of the texts, each once, sorted: the order the scanner returns texts in is no part of the row."""
    return sorted({line for text in texts for line in map(str.strip, text.splitlines())
                   if COPYRIGHT.match(line) and not PLACEHOLDER.search(line)})


def row(package, version, licenses, texts, part):
    return {'package': package, 'version': version, 'license': ' AND '.join(sorted(licenses)),
            'copyright': '\n'.join(copyright_lines(texts)), 'parts': part}


def render(rows):
    out = io.StringIO(newline='')
    writer = csv.DictWriter(out, HEADER, lineterminator='\r\n')
    writer.writeheader()
    writer.writerows(sorted(rows, key=lambda item: (item['package'], item['version'])))
    return out.getvalue().encode('utf-8')


def parse(data, part):
    """Rows of one producer's list; each row must name that producer only."""
    reader = csv.DictReader(io.StringIO(data.decode('utf-8'), newline=''))
    if tuple(reader.fieldnames or ()) != HEADER:
        raise ValueError(f'Unexpected package list header from {part}')
    rows = list(reader)
    if not rows or any(item['parts'] != part or None in item or not item['package'] or not item['version'] for item in rows):
        raise ValueError(f'Invalid package list rows from {part}')
    return rows


def merge(*lists):
    """One row per package and version over the parts; a package whose license or copyright differs between
    parts fails, since one of the lists is then wrong."""
    merged = {}
    for rows in lists:
        for item in rows:
            key = item['package'], item['version']
            prior = merged.get(key)
            if prior is None:
                merged[key] = dict(item)
            elif (prior['license'], prior['copyright']) != (item['license'], item['copyright']):
                raise ValueError(f'Package lists disagree on {key[0]} {key[1]}')
            elif item['parts'] not in prior['parts'].split('; '):
                parts = set(prior['parts'].split('; ')) | {item['parts']}
                prior['parts'] = '; '.join(part for part in PARTS if part in parts)
    return list(merged.values())
