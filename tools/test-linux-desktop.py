#!/usr/bin/env python3
"""Exercise AppImage handoff, bundled ACP after handoff and managed-owner Quit."""
import json
import os
from pathlib import Path
import re
import select
import signal
import subprocess
import sys
import time
import tempfile
from urllib.parse import urlsplit, parse_qs
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]


def retirement_window_seconds():
    source = (ROOT / "src/launcher/linux.rs").read_text(encoding="utf-8")
    values = {}
    for name in ("RETIRE_GRACE_SECS", "RETIRE_REAP_SECS"):
        match = re.search(rf"const {name}: u64 = (\d+);", source)
        if not match:
            raise RuntimeError(f"launcher retirement bound {name} is missing")
        values[name] = int(match.group(1))
    return values["RETIRE_GRACE_SECS"] + values["RETIRE_REAP_SECS"]


def main():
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
import json, os, sys, urllib.request
url = sys.argv[1]
with urllib.request.urlopen(url, timeout=10) as response:
    page = response.read()
    assert response.status == 200 and b"<html" in page.lower()
with open(os.environ["STUDIO_HANDOFF_FIFO"], "w") as pipe:
    pipe.write(json.dumps({"url": url, "appdir": os.environ["APPDIR"]}) + "\\n")
''', encoding="utf-8")
        opener.chmod(0o755)
        env = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=str(config),
                   SHELLBOY_DATA_DIR=str(data), PATH=f"{fakebin}:{os.environ['PATH']}",
                   STUDIO_HANDOFF_FIFO=str(handoff))
        fifo = os.open(handoff, os.O_RDWR | os.O_NONBLOCK)
        app = None
        ws_client = None
        reused = None
        try:
            app = subprocess.Popen([str(appimage)], env=env, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL)
            ready, _, _ = select.select([fifo], [], [], 120)
            if not ready:
                raise TimeoutError("default-browser handoff was not invoked")
            with os.fdopen(os.dup(fifo), "r") as stream:
                handoff_data = json.loads(stream.readline())
            url = handoff_data["url"]
            appdir = Path(handoff_data["appdir"])
            parts = urlsplit(url)
            token = parse_qs(parts.fragment).get("token", [None])[0]
            if not token:
                raise RuntimeError("browser handoff URL did not carry the session token")
            base = f"{parts.scheme}://{parts.netloc}"
            request = Request(base + "/auth", data=json.dumps({"token": token}).encode(),
                              headers={"Content-Type": "application/json", "Origin": base})
            with urlopen(request, timeout=10) as response:
                if response.status != 204:
                    raise RuntimeError(f"auth exchange failed: HTTP {response.status}")
                cookie = response.headers["Set-Cookie"].split(";", 1)[0]
            ws_client = subprocess.Popen(
                ["node", str(ROOT / "tools/linux-ws-client.mjs"),
                 f"ws://{parts.netloc}/ws", base, cookie],
                cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.PIPE, text=True)
            state = json.loads(ws_client.stdout.readline())
            if state.get("phase") != "running" or not state.get("instance_id"):
                raise RuntimeError(f"managed Core did not reach running state: {state}")

            # A second launch must reuse the running Studio, hand it off, and return.
            reused = subprocess.Popen([str(appimage)], env=env, stdout=subprocess.DEVNULL,
                                      stderr=subprocess.DEVNULL)
            ready, _, _ = select.select([fifo], [], [], 30)
            if not ready:
                raise TimeoutError("second invocation did not hand off the running Studio")
            with os.fdopen(os.dup(fifo), "r") as stream:
                reused_handoff = json.loads(stream.readline())
            if reused_handoff["url"] != url:
                raise RuntimeError("second invocation did not reuse the running Studio URL")
            if reused.wait(timeout=30) != 0 or app.poll() is not None:
                raise RuntimeError("reused invocation did not return while Studio remained running")

            # The opener has returned. Resolve and exercise the exact executable in the live AppDir.
            acp = appdir / "usr/bin/shellboy-acp"
            core = appdir / "usr/bin/shellboy"
            if not acp.is_file() or not core.is_file():
                raise RuntimeError("AppImage payload is unavailable after browser handoff")
            initialize = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                                     "params": {"protocolVersion": 1,
                                                "clientInfo": {"name": "appimage-smoke"},
                                                "clientCapabilities": {}}}) + "\n"
            result = subprocess.run(
                [str(acp), "--data-dir", str(data), "--shellboy", str(core)],
                input=initialize, text=True, capture_output=True, timeout=45, check=True)
            response = json.loads(result.stdout.splitlines()[0])
            if response.get("id") != 1 or response.get("result", {}).get("protocolVersion") != 1:
                raise RuntimeError(f"bundled ACP initialize failed: {response}")
            # Authenticated Quit and the owning invocation's clean exit are required witnesses.
            ws_client.stdin.write("quit\n")
            ws_client.stdin.flush()
            ws_client.wait(timeout=15)
            if ws_client.returncode != 0:
                raise RuntimeError(f"authenticated Quit client failed: {ws_client.stderr.read()}")
            if app.wait(timeout=30) != 0:
                raise RuntimeError(f"owning AppImage exited with status {app.returncode} after Quit")
            print("AppImage handoff fetched the UI, authenticated with its URL token, confirmed managed Core running, exercised bundled ACP after opener return, then Quit through Studio")
        finally:
            original = sys.exc_info()[1]
            cleanup_failed = []

            def cleanup_process(label, process, before_wait=None, retirement_window=None):
                if process is None or process.poll() is not None:
                    return
                if before_wait is not None:
                    try:
                        before_wait()
                    except Exception as error:
                        cleanup_failed.append(f"{label} graceful cleanup request: {error}")
                try:
                    process.wait(timeout=retirement_window if retirement_window is not None else 5)
                    return
                except subprocess.TimeoutExpired:
                    if retirement_window is not None:
                        cleanup_failed.append(f"{label} did not exit within the launcher retirement window")
                except Exception as error:
                    cleanup_failed.append(f"{label} wait: {error}")
                    if retirement_window is not None:
                        deadline = time.monotonic() + retirement_window
                        try:
                            process.wait(timeout=max(0, deadline - time.monotonic()))
                        except subprocess.TimeoutExpired:
                            cleanup_failed.append(f"{label} did not exit within the launcher retirement window")
                        except Exception as wait_error:
                            cleanup_failed.append(f"{label} wait within retirement window: {wait_error}")
                if retirement_window is not None:
                    if process.poll() is None:
                        try:
                            process.kill()
                        except Exception as error:
                            cleanup_failed.append(f"{label} kill after retirement window: {error}")
                        try:
                            process.wait(timeout=5)
                        except Exception as error:
                            cleanup_failed.append(f"{label} reap after kill: {error}")
                    return
                try:
                    process.terminate()
                except Exception as error:
                    cleanup_failed.append(f"{label} terminate: {error}")
                try:
                    process.wait(timeout=5)
                    return
                except subprocess.TimeoutExpired:
                    pass
                except Exception as error:
                    cleanup_failed.append(f"{label} reap after terminate: {error}")
                try:
                    process.kill()
                except Exception as error:
                    cleanup_failed.append(f"{label} kill: {error}")
                try:
                    process.wait(timeout=5)
                except Exception as error:
                    cleanup_failed.append(f"{label} reap after kill: {error}")

            if original is not None and ws_client is not None and ws_client.poll() is None:
                def best_effort_quit():
                    ws_client.stdin.write("quit\n")
                    ws_client.stdin.flush()
                cleanup_process("WebSocket client", ws_client, best_effort_quit)
            else:
                cleanup_process("WebSocket client", ws_client)
            cleanup_process(
                "owning AppImage invocation",
                app,
                (lambda: app.send_signal(signal.SIGTERM)) if original is not None else None,
                retirement_window_seconds() if original is not None else None,
            )
            cleanup_process(
                "reused AppImage invocation",
                reused,
                (lambda: reused.send_signal(signal.SIGTERM)) if original is not None else None,
            )
            if ws_client is not None and ws_client.poll() is not None and ws_client.returncode != 0:
                cleanup_failed.append(f"WebSocket client exited with status {ws_client.returncode}")
            if app is not None and app.poll() is not None and app.returncode != 0:
                cleanup_failed.append(f"owning AppImage exited with status {app.returncode}")
            if reused is not None and reused.poll() is not None and reused.returncode != 0:
                cleanup_failed.append(f"reused AppImage exited with status {reused.returncode}")
            try:
                os.close(fifo)
            except Exception as error:
                cleanup_failed.append(f"close handoff FIFO: {error}")
            if cleanup_failed:
                detail = "; ".join(cleanup_failed)
                if original is not None:
                    raise RuntimeError(f"original failure: {original}; cleanup failures: {detail}") from original
                raise RuntimeError(f"cleanup failures: {detail}")


if __name__ == "__main__":
    main()
