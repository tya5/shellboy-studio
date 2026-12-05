#!/usr/bin/env python3
"""Exercise AppImage handoff, bundled ACP after handoff and managed-owner Quit."""
import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit, parse_qs
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]


WAIT = 30
MAX_RECORD = 64 * 1024


def remaining(deadline):
    budget = deadline - time.monotonic()
    if budget <= 0:
        raise TimeoutError("AppImage witness watchdog expired")
    return budget


def read_record(fd, label, received, deadline):
    while len(received) < MAX_RECORD:
        if not select.select([fd], [], [], remaining(deadline))[0]:
            raise TimeoutError(f"{label}: no complete record")
        chunk = os.read(fd, min(4096, MAX_RECORD - len(received)))
        if not chunk:
            raise RuntimeError(f"{label}: EOF before a complete record")
        received.extend(chunk)
        if b"\n" in received:
            value = json.loads(received.split(b"\n", 1)[0])
            if not isinstance(value, dict):
                raise ValueError(f"{label}: expected a JSON object")
            return value
    raise ValueError(f"{label}: oversized record")


# Retirement uses bounded signal escalation, not time-based readiness.
def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


def retire_appimage(process, ws_client=None):
    # The launcher owns the bundle server. Never force-kill the wrapper on a watchdog expiry.
    try:
        if process.poll() is None:
            if ws_client is None:
                process.terminate()
            else:
                ws_client.stdin.write("quit\n")
                ws_client.stdin.flush()
    finally:
        try:
            process.wait(timeout=WAIT)
        except subprocess.TimeoutExpired as error:
            raise TimeoutError("AppImage wrapper did not exit after retirement request") from error


def log_tail(stream):
    end = stream.seek(0, os.SEEK_END)
    stream.seek(max(0, end - MAX_RECORD))
    return stream.read().decode(errors="replace")


def check_acp(acp, core, data, env, deadline):
    initialize = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                  "params": {"protocolVersion": 1, "clientInfo": {"name": "appimage-smoke"},
                             "clientCapabilities": {}}}
    received = bytearray()
    with tempfile.TemporaryFile() as stderr, subprocess.Popen(
        [str(acp), "--data-dir", str(data), "--shellboy", str(core)], env=env,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr,
    ) as process:
        try:
            # ACP retires in-flight effects at stdin EOF; close only after the matching reply.
            process.stdin.write(json.dumps(initialize).encode() + b"\n")
            process.stdin.flush()
            response = read_record(process.stdout.fileno(), "ACP initialize", received, deadline)
            result = response.get("result")
            if (response.get("jsonrpc") != "2.0" or response.get("id") != 1
                    or not isinstance(result, dict) or result.get("protocolVersion") != 1):
                raise ValueError("expected the ACP initialize success response")
            process.stdin.close()
            if process.wait(timeout=remaining(deadline)) != 0:
                raise RuntimeError("ACP failed after stdin closed")
        except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
            observed_exit = process.poll()
            stop(process)
            fd = process.stdout.fileno()
            os.set_blocking(fd, False)
            if select.select([fd], [], [], 0)[0]:
                received.extend(os.read(fd, MAX_RECORD - len(received)))
            raise RuntimeError(
                f"bundled ACP initialize failed: {error}; exit={observed_exit!r} "
                f"(final status={process.returncode}); stdout={bytes(received)!r}; "
                f"stderr={log_tail(stderr)!r}"
            ) from error


def fixture_environment(parent, home, config, data, fakebin, handoff):
    # Never inherit an owner endpoint, instance, or config selector from the caller.
    env = {key: value for key, value in parent.items() if not key.startswith("SHELLBOY_")}
    env.update(HOME=str(home), XDG_CONFIG_HOME=str(config), XDG_DATA_HOME=str(home / ".local/share"),
               SHELLBOY_DATA_DIR=str(data),
               PATH=f"{fakebin}:{parent['PATH']}", STUDIO_HANDOFF_FIFO=str(handoff))
    return env


def main():
    deadline = time.monotonic() + WAIT
    appimage = Path(sys.argv[1]).resolve()
    with tempfile.TemporaryDirectory(prefix="studio-appimage-smoke-") as tmp:
        root = Path(tmp)
        home = root / "home"
        config = home / ".config"
        (config / "shellboy-studio").mkdir(parents=True)
        data = root / "data"
        fakebin = root / "fakebin"
        home.mkdir(exist_ok=True)
        data.mkdir()
        fakebin.mkdir()
        handoff = root / "browser-handoff"
        os.mkfifo(handoff)
        opener = fakebin / "xdg-open"
        opener.write_text('''#!/usr/bin/env python3
import json, os, sys, time, urllib.request
url = sys.argv[1]
remaining = float(os.environ["STUDIO_HANDOFF_DEADLINE"]) - time.monotonic()
if remaining <= 0:
    sys.exit("AppImage witness watchdog expired before handoff")
with urllib.request.urlopen(url, timeout=min(10, remaining)) as response:
    page = response.read()
    assert response.status == 200 and b"<html" in page.lower()
with open(os.environ["STUDIO_HANDOFF_FIFO"], "w") as pipe:
    pipe.write(json.dumps({"url": url, "appdir": os.environ["APPDIR"]}) + "\\n")
''', encoding="utf-8")
        opener.chmod(0o755)
        core_config = root / "core.toml"
        fixture_config = b'# Studio Linux smoke fixture\n'
        core_config.write_bytes(fixture_config)
        sentinel = root / "foreign-profile"
        sentinel.mkdir()
        sentinel_config = sentinel / "config.toml"
        sentinel_config.write_bytes(b'# Do not write this profile\n')
        inherited = dict(os.environ, SHELLBOY_DATA_DIR=str(sentinel),
                         SHELLBOY_SOCKET=str(sentinel / "owner.sock"),
                         SHELLBOY_INSTANCE_ID="7f3b6d06-f090-4058-a85a-9bcab555f681")
        env = fixture_environment(inherited, home, config, data, fakebin, handoff)
        env["STUDIO_HANDOFF_DEADLINE"] = str(deadline)
        launch = [str(appimage), "--config", str(core_config), "--data-dir", str(data)]
        fifo = os.open(handoff, os.O_RDWR | os.O_NONBLOCK)
        app = None
        ws_client = None
        ws_authenticated = False
        reused = None
        ws_stderr = tempfile.TemporaryFile()
        try:
            app = subprocess.Popen(launch, env=env, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL)
            handoff_data = read_record(fifo, "default-browser handoff", bytearray(), deadline)
            url = handoff_data["url"]
            appdir = Path(handoff_data["appdir"])
            if not appdir.is_absolute():
                raise RuntimeError("AppImage handoff did not name an absolute AppDir")
            parts = urlsplit(url)
            token = parse_qs(parts.fragment).get("token", [None])[0]
            if not token:
                raise RuntimeError("browser handoff URL did not carry the session token")
            base = f"{parts.scheme}://{parts.netloc}"
            request = Request(base + "/auth", data=json.dumps({"token": token}).encode(),
                              headers={"Content-Type": "application/json", "Origin": base})
            with urlopen(request, timeout=remaining(deadline)) as response:
                if response.status != 204:
                    raise RuntimeError(f"auth exchange failed: HTTP {response.status}")
                cookie = response.headers.get("Set-Cookie", "").split(";", 1)[0]
                if not cookie:
                    raise RuntimeError("auth exchange did not return a session cookie")
            ws_client = subprocess.Popen(
                ["node", str(ROOT / "tools/linux-ws-client.mjs"),
                 f"ws://{parts.netloc}/ws", base, cookie],
                cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=ws_stderr, text=True)
            state = read_record(ws_client.stdout.fileno(), "launcher state", bytearray(), deadline)
            ws_authenticated = True
            if state.get("phase") != "running" or not state.get("instance_id"):
                raise RuntimeError(f"managed Core did not reach running state: {state}")

            ws_client.stdin.write("config\n")
            ws_client.stdin.flush()
            facts = read_record(ws_client.stdout.fileno(), "selected Core config", bytearray(), deadline)
            endpoint = data / "endpoint.json"
            if (facts.get("config_path") != str(core_config) or endpoint.is_symlink()
                    or not (facts.get("owner_instance") == facts.get("launcher_instance")
                            == json.loads(endpoint.read_bytes()).get("instance_id") == state["instance_id"])):
                raise RuntimeError("bridge selected a Core outside the fixture config or data directory")

            # A second launch must reuse the running Studio, hand it off, and return.
            reused = subprocess.Popen(launch, env=env, stdout=subprocess.DEVNULL,
                                      stderr=subprocess.DEVNULL)
            reused_handoff = read_record(fifo, "reused browser handoff", bytearray(), deadline)
            if reused_handoff["url"] != url:
                raise RuntimeError("second invocation did not reuse the running Studio URL")
            if reused.wait(timeout=remaining(deadline)) != 0 or app.poll() is not None:
                raise RuntimeError("reused invocation did not return while Studio remained running")

            # The opener has returned. Resolve and exercise the exact executable in the live AppDir.
            acp = appdir / "usr/bin/shellboy-acp"
            core = appdir / "usr/bin/shellboy"
            if not all(path.is_file() and os.access(path, os.X_OK) for path in (acp, core)):
                raise RuntimeError("AppImage ACP or Core executable unavailable after browser handoff")
            check_acp(acp, core, data, env, deadline)
        finally:
            original = sys.exc_info()[1]
            cleanup_failed = []
            if original is not None:
                print(f"AppImage processes at failure: owning={app.poll() if app else None}, "
                      f"reused={reused.poll() if reused else None}, "
                      f"ws-client={ws_client.poll() if ws_client else None}; "
                      f"ws stderr={log_tail(ws_stderr)!r}", file=sys.stderr)

            def attempt(label, action):
                try:
                    action()
                except Exception as error:
                    cleanup_failed.append(f"{label}: {error}")

            quit_client = ws_client if ws_authenticated and ws_client.poll() is None else None
            if app is not None:
                attempt("retire owning AppImage", lambda: retire_appimage(app, quit_client))
            if original is None:
                # The success path still requires authenticated Quit and both clean exits.
                if quit_client is None:
                    cleanup_failed.append("authenticated Quit client was unavailable")
                if app.returncode != 0:
                    cleanup_failed.append(f"owning AppImage exit status: {app.returncode}")
                if quit_client is not None:
                    attempt("wait for authenticated Quit client", lambda: quit_client.wait(timeout=WAIT))
                    if quit_client.returncode != 0:
                        cleanup_failed.append(f"authenticated Quit client exit: {quit_client.returncode}; "
                                              f"stderr={log_tail(ws_stderr)!r}")
            if ws_client is not None:
                attempt("retire WebSocket client", lambda: stop(ws_client))
            if reused is not None:
                attempt("retire reused AppImage", lambda: retire_appimage(reused))
            attempt("close handoff FIFO", lambda: os.close(fifo))
            ws_stderr.close()
            if cleanup_failed:
                detail = "; ".join(cleanup_failed)
                if original is not None:
                    original.add_note(f"cleanup failures: {detail}")
                else:
                    raise RuntimeError(f"cleanup failures: {detail}")
        if (list(sentinel.iterdir()) != [sentinel_config]
                or sentinel_config.read_bytes() != b'# Do not write this profile\n'
                or core_config.read_bytes() != fixture_config):
            raise RuntimeError("packaged smoke altered fixture or sentinel configuration")
        print("AppImage handoff fetched the UI, authenticated with its URL token, confirmed managed Core running, exercised bundled ACP after opener return, then Quit through Studio")


if __name__ == "__main__":
    main()
