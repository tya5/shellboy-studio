#!/bin/sh
# Move the Core pin in one step (#545): the two `rev` lines in Cargo.toml, Cargo.lock, and the
# source of every reviewed shellboy-* notice entry. Fails, before touching the notice sources,
# if a reviewed Core license text differs from its reviewed sha256 at the new revision.
set -eu

if [ "$#" -ne 1 ] || ! printf '%s\n' "$1" | grep -Eqx '[0-9a-f]{40}'; then
    echo "Usage: $0 FULL_CORE_COMMIT_SHA" >&2
    exit 2
fi
sha=$1
cd "$(dirname "$0")/.."

python3 - "$sha" <<'EOF'
import re, sys
from pathlib import Path
sha = sys.argv[1]
path = Path('Cargo.toml')
text, count = re.subn(
    r'^(shellboy(?:-protocol)? = \{ git = "https://github\.com/tya5/shellboy", rev = ")[0-9a-f]{40}(" \})$',
    lambda m: m.group(1) + sha + m.group(2), path.read_text(), flags=re.M)
if count != 2:
    sys.exit(f'Cargo.toml: expected the shellboy and shellboy-protocol rev lines, found {count}')
path.write_text(text)
EOF

cargo update -p shellboy -p shellboy-protocol --precise "$sha"

python3 - "$sha" <<'EOF'
import hashlib, json, subprocess, sys
from pathlib import Path
sha = sys.argv[1]
core = 'git+https://github.com/tya5/shellboy?rev='
source = f'{core}{sha}#{sha}'
metadata = json.loads(subprocess.run(['cargo', 'metadata', '--locked', '--format-version', '1'],
                                     check=True, capture_output=True, text=True).stdout)
locked = {f"{p['name']} {p['version']}": p for p in metadata['packages'] if p['source'] == source}
path = Path('tools/notice-sources/sources.json')
sources = json.loads(path.read_text())
reviewed = [key for key, entry in sources['packages'].items()
            if key.startswith('shellboy-') and entry.get('source', '').startswith(core)]
if not reviewed:
    sys.exit('sources.json: no reviewed shellboy-* entry')
for key in reviewed:
    entry = sources['packages'][key]
    package = locked.get(key)
    if package is None:
        sys.exit(f'{key} is not locked at {sha}: a new Core package version needs a notice review')
    text = Path(package['manifest_path']).parent / entry['package_file']
    digest = hashlib.sha256(text.read_bytes()).hexdigest()
    if digest != entry['sha256']:
        sys.exit(f"{key}: {entry['package_file']} sha256 {digest} differs from the reviewed "
                 f"{entry['sha256']}; review the Core license before pinning")
    entry['source'] = source
path.write_text(json.dumps(sources, indent=2) + '\n')
print(f'Pinned Core {sha}: Cargo.toml, Cargo.lock and {len(reviewed)} reviewed notice sources')
EOF
