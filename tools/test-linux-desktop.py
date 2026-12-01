#!/usr/bin/env python3
"""Run the packaged AppImage headlessly and fetch its served Studio UI."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request


def main():
    appimage = Path(sys.argv[1]).resolve()
    with tempfile.TemporaryDirectory(prefix="studio-appimage-smoke-") as tmp:
        root = Path(tmp)
        home = root / "home"
        config = home / ".config"
        studio_config = config / "shellboy-studio"
        data = root / "data"
        fakebin = root / "fakebin"
        home.mkdir()
        config.mkdir()
        studio_config.mkdir()
        data.mkdir()
        fakebin.mkdir()
        opener = fakebin / "xdg-open"
        opener.write_text("""#!/usr/bin/env python3
import os, sys, time, urllib.error, urllib.request
url = sys.argv[1]
for attempt in range(80):
    try:
        with urllib.request.urlopen(url, timeout=1) as response:
            page = response.read()
            assert response.status == 200 and b'<html' in page.lower(), response.status
            open(os.environ['STUDIO_SMOKE_URL'], 'w').write(url)
            break
    except (OSError, urllib.error.URLError):
        if attempt == 79:
            raise
        time.sleep(0.25)
""", encoding="utf-8")
        opener.chmod(0o755)
        env = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=str(config),
                   SHELLBOY_DATA_DIR=str(data), PATH=f"{fakebin}:{os.environ['PATH']}",
                   APPIMAGE_EXTRACT_AND_RUN="1", STUDIO_SMOKE_URL=str(root / "opened-url"))
        child = None
        try:
            child = subprocess.Popen([str(appimage)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
            deadline = time.monotonic() + 60
            while time.monotonic() < deadline and not (root / "opened-url").is_file():
                if child.poll() is not None:
                    raise RuntimeError(f"AppImage exited before opening UI ({child.returncode}): {child.stderr.read()}")
                time.sleep(0.1)
            if not (root / "opened-url").is_file():
                raise RuntimeError("timed out waiting for the packaged launcher to serve Studio")
            try:
                returncode = child.wait(timeout=30)
            except subprocess.TimeoutExpired as error:
                raise RuntimeError("desktop launcher did not return after opening the UI") from error
            if returncode != 0:
                raise RuntimeError(f"AppImage launch failed ({returncode}): {child.stderr.read()}")
            opened = root / "opened-url"
            if not opened.is_file():
                raise RuntimeError("launcher did not invoke xdg-open")
            url = opened.read_text()
            with urllib.request.urlopen(url, timeout=5) as response:
                assert response.status == 200
                assert b'<html' in response.read().lower()
            print("AppImage headless launch served the Studio UI")
        finally:
            for marker in studio_config.rglob("running.json"):
                try:
                    pid = json.loads(marker.read_text())["pid"]
                    os.kill(pid, signal.SIGTERM)
                except (OSError, ValueError, KeyError, json.JSONDecodeError):
                    pass
            deadline = time.monotonic() + 20
            while time.monotonic() < deadline and any(studio_config.rglob("running.json")):
                time.sleep(0.1)
            if child is not None and child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()


if __name__ == "__main__":
    main()
