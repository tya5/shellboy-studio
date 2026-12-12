#!/usr/bin/env python3
"""Witness exact-owner sidebar replacement in a disposable browser and owner pair."""
import argparse
from contextlib import contextmanager
from queue import Queue
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from time import monotonic


def sibling(name):
    spec = spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('core', 'studio', 'chrome'):
        parser.add_argument(f'--{name}', required=True, type=Path)
    args = parser.parse_args()
    core, studio, chrome = (path.resolve(strict=True) for path in (args.core, args.studio, args.chrome))
    deadline = monotonic() + 60
    run_driver = sibling('tail-e2e').run_driver
    isolated = sibling('isolated-owner')

    @contextmanager
    def bridge_owner(root, data, env, deadline):
        events = Queue()
        relay = Path(__file__).with_name('summary-wait-relay.py')
        with isolated.child(['python3', '-B', relay, data], root, env, events) as proc:
            isolated.ready(events, proc, lambda line: line == 'ready', deadline)
            yield root / 'bridge-owner'

    with isolated.isolated_pair(core, studio, deadline=deadline, bridge_owner=bridge_owner) as (_, _, url, root, _):
        status = run_driver(['node', Path(__file__).with_suffix('.mjs'), chrome, core, root], url, deadline)
        if status:
            raise SystemExit(status if status > 0 else 128 - status)


if __name__ == '__main__':
    main()
