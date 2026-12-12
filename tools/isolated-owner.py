#!/usr/bin/env python3
"""Start a disposable Core/Studio pair for manual development or visual checks."""

import argparse
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
from queue import Empty, Queue
import re
import signal
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
import time
from urllib.request import ProxyHandler, build_opener


def scratch_environment(root):
    # Do not copy owner routing, config, credentials, proxy or application variables.
    env = {name: os.environ[name] for name in ('PATH', 'SystemRoot', 'WINDIR') if name in os.environ}
    for name in ('HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
                 'XDG_RUNTIME_DIR', 'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP'):
        directory = root / name.lower()
        directory.mkdir(mode=0o700)
        env[name] = str(directory)
    return env


@contextmanager
def child(args, root, env, events):
    proc = subprocess.Popen(args, cwd=root, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, text=True)

    def read():
        try:
            for line in proc.stdout:
                events.put((proc, line.rstrip()))
        finally:
            events.put((proc, None))

    reader = Thread(target=read, daemon=True)
    reader.start()
    try:
        yield proc
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        reader.join(timeout=2)
        proc.stdout.close()


def next_event(events, deadline):
    budget = None if deadline is None else deadline - time.monotonic()
    if budget is not None and budget <= 0:
        raise RuntimeError('scratch pair startup watchdog expired')
    try:
        proc, line = events.get(timeout=budget)
    except Empty as error:
        raise RuntimeError('scratch pair startup watchdog expired') from error
    if line is None:
        raise RuntimeError(f'scratch child {proc.pid} closed stdout; no fallback owner will be used')
    return proc, line


def ready(events, expected, parse, deadline):
    while True:
        proc, line = next_event(events, deadline)
        if proc is expected and (result := parse(line)) is not None:
            return result


def owner_ready(line):
    try:
        row = json.loads(line)
    except ValueError:
        return None
    return row if isinstance(row, dict) and row.get('event') == 'ready' else None


@contextmanager
def isolated_pair(core, studio, base_url="http://127.0.0.1:9/v1", model="offline", *, deadline=None, bridge_owner=None):
    with TemporaryDirectory(prefix='studio-isolated-') as scratch, ExitStack() as stack:
        root = Path(scratch).resolve(strict=True)
        env = scratch_environment(root)
        data, config, auth = (root / name for name in ('data', 'config.toml', 'studio-auth'))
        data.mkdir(mode=0o700)
        config.write_text('default_connection = "fixture"\n'
                          f'default_model = {json.dumps(model)}\n'
                          '[connections.fixture]\n'
                          f'base_url = {json.dumps(base_url)}\n', encoding='utf-8')
        events = Queue()
        if deadline is None:
            deadline = time.monotonic() + 15
        owner = stack.enter_context(child([core, 'serve', '--data-dir', data, '--config', config], root, env, events))
        row = ready(events, owner, owner_ready, deadline)
        if row.get('data_dir') != str(data) or not row.get('instance_id') or owner.poll() is not None:
            raise RuntimeError('Core did not start in the owned scratch data directory')
        endpoint = data / 'endpoint.json'
        if endpoint.is_symlink() or json.loads(endpoint.read_text(encoding='utf-8')).get('instance_id') != row['instance_id']:
            raise RuntimeError('scratch endpoint does not belong to the started Core')
        bridge_data = stack.enter_context(bridge_owner(root, data, env, deadline)) if bridge_owner else data
        bridge = stack.enter_context(child([studio, '--listen', '127.0.0.1:0', '--data-dir', bridge_data,
                                                    '--config-dir', auth], root, env, events))
        opened = ready(events, bridge, lambda line: re.fullmatch(r'open (http://127\.0\.0\.1:\d+/)', line), deadline)
        if owner.poll() is not None or bridge.poll() is not None:
            raise RuntimeError('scratch pair exited during startup')
        yield owner, bridge, opened[1] + "#token=" + (auth / "token").read_text(encoding="utf-8").strip(), root, events


def pair(core, studio, check):
    deadline = time.monotonic() + 15
    with isolated_pair(core, studio, deadline=deadline) as (_, _, url, _, events):
        if check:
            # Socket timeouts are per operation. Bound the complete HTTP exchange
            # (including its body) by the same startup deadline on every platform.
            result = Queue()

            def probe():
                try:
                    budget = deadline - time.monotonic()
                    if budget <= 0:
                        raise TimeoutError('scratch pair startup watchdog expired before health check')
                    opener = build_opener(ProxyHandler({}))
                    with opener.open(url.split('/#')[0] + '/healthz', timeout=budget) as response:
                        if response.read(3) != b'ok':
                            raise RuntimeError('scratch Studio returned unexpected health response')
                except Exception as error:
                    result.put(error)
                else:
                    result.put(None)

            Thread(target=probe, daemon=True).start()
            try:
                error = result.get(timeout=max(0, deadline - time.monotonic()))
            except Empty as timeout:
                raise TimeoutError('scratch pair startup watchdog expired during health check') from timeout
            if error is not None:
                raise error
            if time.monotonic() >= deadline:
                raise TimeoutError('scratch pair startup watchdog expired during health check')
            print('Isolated Core and Studio started; scratch health check passed.')
            return
        print(url, flush=True)
        while True:
            next_event(events, None)


def interrupt(_signal, _frame):
    raise KeyboardInterrupt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--core', type=Path, required=True, help='exact pinned Core executable')
    parser.add_argument('--studio', type=Path, required=True, help='Studio executable with embedded frontend')
    parser.add_argument("--check", action="store_true", help="check isolated startup and exit without printing the token")
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, interrupt)
    try:
        pair(args.core.resolve(strict=True), args.studio.resolve(strict=True), args.check)
    except KeyboardInterrupt:
        return
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(1, f'isolated owner: {error}\n')


if __name__ == '__main__':
    main()
