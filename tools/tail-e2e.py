#!/usr/bin/env python3
"""Run the headless browser tail witness against a disposable exact owner pair."""
import argparse
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.util import module_from_spec, spec_from_file_location
import json
import os
from pathlib import Path
import shlex
import signal
import subprocess
from threading import Event, Thread
from time import monotonic

spec = spec_from_file_location("isolated_owner", Path(__file__).with_name("isolated-owner.py"))
isolated_owner = module_from_spec(spec)
spec.loader.exec_module(isolated_owner)


LONG_TEXT = 'e2e long ' + ' '.join(f'w{i:05d}' for i in range(3500)) + ' LONG_END'
MIXED_TEXT = 'e2e mixed ' + ' '.join(f'm{i:05d}' for i in range(3500)) + ' MIXED_END'


@contextmanager
def provider(deadline, tool_preview_repro=False):
    def await_gate(event):
        return monotonic() < deadline and event.wait(max(0, deadline - monotonic()))

    entered = {name: Event() for name in ('queued', 'shell', 'reconnect', 'compact', 'scroll', 'stream', 'grow', 'reply', 'reply-grow', 'kept', 'long', 'mixed')}
    release = {name: Event() for name in entered}
    shell_called = Event()
    mixed_called = Event()
    markers = {f'e2e {marker}': marker for marker in (
        'idle send', 'scroll seed', 'stream send', 'kept send', 'long send', 'mixed send',
        *(f'{name} {stage}' for name in entered if name not in ('stream', 'grow', 'reply', 'reply-grow', 'kept', 'long', 'mixed') for stage in ('start', 'send'))
    )}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def send(self, body, content_type='application/json', *, stages=()):
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body) + sum(len(chunk) for _, chunk in stages)))
            self.end_headers()
            for gate, chunk in stages:
                self.wfile.write(chunk)
                self.wfile.flush()
                entered[gate].set()
                if not await_gate(release[gate]):
                    return  # Abort the partial response; never report a release on expiry.
            self.wfile.write(body)

        def do_GET(self):
            if self.path == '/v1/models':
                self.send(b'{"object":"list","data":[{"id":"mock","object":"model"}]}')
                return
            if self.path == '/fixture-shell':
                entered['shell'].set()
                if not await_gate(release['shell']):
                    self.send_error(504, 'Tail run watchdog expired')
                    return
                self.send(b'shell gate released\n', 'text/plain')
                return
            for name, event in entered.items():
                if self.path == f'/wait-entered/{name}':
                    if not await_gate(event):
                        self.send_error(504, 'Tail run watchdog expired')
                        return
                    self.send(b'{}')
                    return
                if self.path == f'/entered/{name}':
                    self.send(json.dumps({'entered': event.is_set(), 'released': release[name].is_set()}).encode())
                    return
            self.send_error(404)

        def do_POST(self):
            for name, event in release.items():
                if self.path == f'/release/{name}' and entered[name].is_set():
                    event.set()
                    self.send(b'{}')
                    return
            if self.path != '/v1/responses':
                self.send_error(404)
                return
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 1024 * 1024:
                self.send_error(400)
                return
            try:
                items = json.loads(self.rfile.read(size))['input']
                if not isinstance(items, list):
                    raise ValueError('expected a Responses input array')
                user = next((item for item in reversed(items) if item.get('role') == 'user'), {})
                user_text = [part['text'] for part in user.get('content', []) if part.get('type') == 'input_text']
                marker = markers.get(''.join(user_text))
                assistant_text = (part.get('text') for item in items if item.get('role') == 'assistant'
                                  for part in item.get('content', []) if part.get('type') == 'output_text')
                trimmed = 'e2e idle answer' not in assistant_text
            except (TypeError, KeyError, ValueError, AttributeError):
                self.send_error(400, 'Invalid Responses input')
                return
            if marker is None:
                self.send_error(422, 'Unknown latest user turn')
                return
            if marker == 'compact send' and not trimmed:
                self.send_error(422, 'Compaction did not trim the earlier answer before the queued send ran')
                return
            name, stage = marker.split()
            if name in entered and name != 'shell' and stage == 'start' and not entered[name].is_set():
                entered[name].set()
                if not await_gate(release[name]):
                    self.send_error(504, 'Tail run watchdog expired')
                    return
            preview_tool = tool_preview_repro and marker == 'stream send' and not shell_called.is_set()
            # Long commentary and a tool call in one response: the streamed prose is longer than its saved item.
            mixed_tool = tool_preview_repro and marker == 'mixed send' and not mixed_called.is_set()
            if (marker == 'shell start' or preview_tool) and not shell_called.is_set():
                shell_called.set()
                output = dict(type='function_call', status='completed', call_id='tail-e2e-shell', name='shell',
                              arguments=json.dumps({'command': f'curl -fsS --noproxy "*" {shlex.quote(origin + "/fixture-shell")}' }))
            elif mixed_tool:
                mixed_called.set()
                output = [dict(id='commentary', type='message', role='assistant', status='completed', phase='commentary',
                               content=[dict(type='output_text', text=MIXED_TEXT)]),
                          dict(type='function_call', status='completed', call_id='tail-e2e-mixed', name='shell',
                               arguments=json.dumps({'command': 'echo e2e-mixed-tool'}))]
            else:
                text = 'e2e ' + marker.replace(' send', ' answer').replace(' start', ' finished')
                if marker == 'scroll seed':
                    text += '\n\n' + '\n\n'.join(f'Scroll fixture paragraph {i}.' for i in range(45))
                if marker == 'long send':
                    text = LONG_TEXT
                output = dict(id='message', type='message', role='assistant', status='completed',
                              content=[dict(type='output_text', text=text)])
            response = dict(type='response.completed', response=dict(id='response', status='completed', output=output if mixed_tool else [output],
                usage=dict(input_tokens=10, input_tokens_details=dict(cached_tokens=0), output_tokens=2,
                           output_tokens_details=dict(reasoning_tokens=0), total_tokens=12)))
            def sse(event):
                return f'data: {json.dumps(event)}\n\n'.encode()

            def delta(item, text):
                return sse(dict(type='response.output_text.delta', item_id=item, content_index=0, delta=text))

            if preview_tool:
                stages = [('stream', delta('commentary', 'e2e stream')),
                          ('grow', delta('commentary', '\n\nCommentary continues before the tool.'))]
                self.send(sse(response), 'text/event-stream', stages=stages)
            elif marker == 'kept send':
                # The reply stays held after its first delta while the reader loses its socket.
                self.send(delta('message', ' answer') + sse(response), 'text/event-stream',
                          stages=[('kept', delta('message', 'e2e kept'))])
            elif mixed_tool:
                self.send(sse(response), 'text/event-stream', stages=[('mixed', delta('commentary', MIXED_TEXT))])
            elif marker == 'long send':
                # Longer than the 16 KiB saved item, so History saves a prefix of the live text.
                self.send(sse(response), 'text/event-stream', stages=[('long', delta('message', LONG_TEXT))])
            elif marker == 'stream send':
                stages = [('reply', delta('message', 'e2e stream')),
                          ('reply-grow', delta('message', ' answer'))] if tool_preview_repro else [('stream', delta('message', 'e2e stream'))]
                final_delta = b'' if tool_preview_repro else delta('message', ' answer')
                self.send(final_delta + sse(response), 'text/event-stream', stages=stages)
            else:
                self.send(sse(response), 'text/event-stream')

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        origin = f'http://127.0.0.1:{server.server_port}'
        thread = Thread(target=server.serve_forever)
        thread.start()
        def release_gates():
            for event in (*entered.values(), *release.values()):
                event.set()

        try:
            yield origin, release_gates
        finally:
            release_gates()
            server.shutdown()
            thread.join()


def run_driver(command, url, deadline, tool_preview_repro=False, captures=None):
    # Node, Chrome, and the driver's other children share a private process group.
    remaining = deadline - monotonic()
    if remaining <= 0:
        raise TimeoutError('Tail run watchdog expired before driver startup')
    mode = ["--tool-preview-repro", str(captures) if captures else ""] if tool_preview_repro else []
    with subprocess.Popen([*command, str(int(remaining * 1000)), *mode], stdin=subprocess.PIPE,
                          text=True, start_new_session=True) as process:
        try:
            process.communicate(input=url, timeout=max(0, deadline - monotonic()))
        except subprocess.TimeoutExpired as error:
            raise TimeoutError('Tail run watchdog expired; retiring the driver group') from error
        finally:
            # Also retire Chrome if Node exited without closing it.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        return process.returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('core', 'studio', 'chrome'):
        parser.add_argument(f'--{name}', required=True, type=Path)
    parser.add_argument('--tool-preview-repro', action='store_true', help='witness streamed commentary, tool and reply in place, a shown reply kept across a reconnect, a reply longer than its saved prefix, and long commentary committed beside its tool call')
    parser.add_argument('--captures', type=Path)
    args = parser.parse_args()
    if args.captures and not args.tool_preview_repro:
        parser.error('--captures requires --tool-preview-repro')
    if args.captures:
        args.captures.mkdir(parents=True, exist_ok=False)
    core, studio, chrome = (path.resolve(strict=True) for path in (args.core, args.studio, args.chrome))
    deadline = monotonic() + 180
    with provider(deadline, args.tool_preview_repro) as (fixture, release_gates), isolated_owner.isolated_pair(
        core, studio, fixture + '/v1', model='mock', deadline=deadline,
    ) as (_, _, url, root, _):
        # No live profile/API keys or proxy config: only the disposable pair and fixture URLs.
        driver = Path(__file__).with_suffix('.mjs').resolve()

        try:
            status = run_driver(['node', driver, root / 'chrome', fixture, chrome, core, root], url, deadline, args.tool_preview_repro, args.captures and args.captures.resolve())
        finally:
            release_gates()
        if status:
            raise SystemExit(status if status > 0 else 128 - status)


if __name__ == '__main__':
    main()
