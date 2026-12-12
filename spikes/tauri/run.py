#!/usr/bin/env python3
"""Run a disposable Studio pair and open its exact authenticated URL in WKWebView."""
import argparse
import importlib.util
from pathlib import Path
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('core', 'bridge', 'shell'):
        parser.add_argument(f'--{name}', type=lambda value: Path(value).resolve(strict=True), required=True)
    parser.add_argument('--reopen', action='store_true', help='Reopen a window on the same running pair')
    args = parser.parse_args()
    harness = Path(__file__).resolve().parents[2] / 'tools' / 'isolated-owner.py'
    spec = importlib.util.spec_from_file_location('isolated_owner', harness)
    isolated = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(isolated)
    with isolated.isolated_pair(args.core, args.bridge) as (owner, bridge, url, root, _):
        env = {name: str(root / name.lower()) for name in ('HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME')}
        print(f'Disposable Core pid={owner.pid}, Studio pid={bridge.pid}', flush=True)
        for _ in range(2 if args.reopen else 1):
            if owner.poll() is not None or bridge.poll() is not None:
                raise RuntimeError('Disposable pair exited; no fallback owner')
            subprocess.run([args.shell], input=url + '\n', text=True, cwd=root, env=env, check=True)


if __name__ == '__main__':
    main()
