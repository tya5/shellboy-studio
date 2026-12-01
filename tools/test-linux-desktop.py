#!/usr/bin/env python3
"""Exercise AppImage handoff, bundled tool availability and managed-Core readiness."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile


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
        result = root / "handoff-result"
        opener = fakebin / "xdg-open"
        opener.write_text('''#!/usr/bin/env python3
import base64, json, os, secrets, socket, struct, subprocess, sys, urllib.request
from pathlib import Path
from urllib.parse import urlsplit
url = sys.argv[1]
parts = urlsplit(url)
base = f"{parts.scheme}://{parts.netloc}"
with urllib.request.urlopen(url, timeout=5) as response:
    page = response.read()
    assert response.status == 200 and b"<html" in page.lower()
# Run an actual bundled executable only after the browser handoff has fetched the UI.
tool = subprocess.run(["shellboy-acp", "--version"], check=True, capture_output=True, text=True)
with open(os.environ["STUDIO_SMOKE_RESULT"], "w") as output:
    output.write(tool.stdout)
token = Path(os.environ["XDG_CONFIG_HOME"]) / "shellboy-studio" / "token"
body = json.dumps({"token": token.read_text().strip()}).encode()
request = urllib.request.Request(base + "/auth", data=body, headers={"Content-Type": "application/json", "Origin": base})
with urllib.request.urlopen(request, timeout=5) as response:
    cookie = response.headers["Set-Cookie"].split(";", 1)[0]
key = base64.b64encode(secrets.token_bytes(16)).decode()
sock = socket.create_connection((parts.hostname, parts.port), timeout=60)
sock.sendall((f"GET /ws HTTP/1.1\\r\\nHost: {parts.netloc}\\r\\nOrigin: {base}\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Version: 13\\r\\nSec-WebSocket-Key: {key}\\r\\nCookie: {cookie}\\r\\n\\r\\n").encode())
buffer = b""
while b"\\r\\n\\r\\n" not in buffer:
    buffer += sock.recv(4096)
headers, buffer = buffer.split(b"\\r\\n\\r\\n", 1)
assert b" 101 " in headers.split(b"\\r\\n", 1)[0], headers
def read_exact(size):
    global buffer
    while len(buffer) < size:
        buffer += sock.recv(4096)
    result, buffer = buffer[:size], buffer[size:]
    return result
def read_frame():
    first, second = read_exact(2)
    length = second & 0x7f
    if length == 126:
        length = struct.unpack("!H", read_exact(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", read_exact(8))[0]
    payload = read_exact(length)
    if second & 0x80:
        mask = read_exact(4)
        payload = bytes(value ^ mask[i % 4] for i, value in enumerate(payload))
    return first & 0x0f, payload
while True:
    opcode, frame = read_frame()
    if opcode == 1:
        message = json.loads(frame)
        if message.get("t") == "launcher_state":
            state = message["state"]
            if state.get("phase") == "running" and state.get("instance_id"):
                break
        if message.get("t") == "error":
            raise RuntimeError(message)
payload = b'{"t":"launcher","action":"exit"}'
mask = secrets.token_bytes(4)
masked = bytes(value ^ mask[i % 4] for i, value in enumerate(payload))
sock.sendall(bytes([0x81, 0x80 | len(payload)]) + mask + masked)
sock.close()
''', encoding="utf-8")
        opener.chmod(0o755)
        env = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=str(config),
                   SHELLBOY_DATA_DIR=str(data), PATH=f"{fakebin}:{os.environ['PATH']}",
                   APPIMAGE_EXTRACT_AND_RUN="1", STUDIO_SMOKE_RESULT=str(result))
        child = subprocess.Popen([str(appimage)], env=env, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.PIPE, text=True)
        try:
            returncode = child.wait(timeout=120)
            stderr = child.stderr.read()
            if returncode != 0:
                raise RuntimeError(f"AppImage exited {returncode}: {stderr}")
            if not result.is_file() or not result.read_text().strip():
                raise RuntimeError("bundled shellboy-acp did not run after browser handoff")
            if "bundled Core ready; keeping the AppImage payload" not in stderr:
                raise RuntimeError(f"bundle server did not report managed Core readiness: {stderr}")
            print("AppImage handoff fetched Studio, ran bundled shellboy-acp, observed managed Core readiness, and exited via Studio Quit")
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()


if __name__ == "__main__":
    main()
