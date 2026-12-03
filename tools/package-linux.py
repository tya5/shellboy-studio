#!/usr/bin/env python3
"""Build and inspect the x86_64 Linux Studio desktop AppImage."""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

import desktop_services
import notice_payload

TARGET = "x86_64-unknown-linux-gnu"
BRAND_ICON = Path(__file__).resolve().parents[1] / "web/app/public/brand/studio-teal-512.png"


def artifact_name(release_tag):
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", release_tag):
        raise ValueError("expected a stable release tag")
    return f"shellboy-studio-desktop-{release_tag}-x86_64.AppImage"


def app_dir(root, studio_bin, core_bin, services):
    appdir = root / "AppDir"
    bindir = appdir / "usr/bin"
    bindir.mkdir(parents=True)
    for source, name in ((studio_bin, "shellboy-studio-desktop"), (core_bin, "shellboy")):
        if not source.is_file() or not os.access(source, os.X_OK):
            raise ValueError(f"bundle input must be executable: {source}")
        shutil.copy2(source, bindir / name)
    entries = desktop_services.package_entries(services, TARGET, "usr/bin/", "usr/")
    required = {"usr/bin/shellboy-acp", "usr/bin/shellboy-editor", "usr/bin/shellboy-mcp"}
    if not required.issubset(entries):
        raise ValueError(f"services bundle is missing required tools: {sorted(required - entries.keys())}")
    for name, source in entries.items():
        target = appdir / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)

    desktop = """[Desktop Entry]
Type=Application
Name=Shellboy Studio
Comment=Local-first agent workspace
Exec=AppRun
TryExec=AppRun
Icon=shellboy-studio
Terminal=false
Categories=Development;Utility;
"""
    (appdir / "shellboy-studio.desktop").write_text(desktop, encoding="utf-8")
    icon = appdir / "shellboy-studio.png"
    shutil.copy2(BRAND_ICON, icon)
    icon_target = appdir / "usr/share/icons/hicolor/512x512/apps/shellboy-studio.png"
    icon_target.parent.mkdir(parents=True)
    shutil.copy2(BRAND_ICON, icon_target)
    desktop_target = appdir / "usr/share/applications/shellboy-studio.desktop"
    desktop_target.parent.mkdir(parents=True)
    shutil.copy2(appdir / "shellboy-studio.desktop", desktop_target)
    apprun = appdir / "AppRun"
    apprun.write_text("""#!/bin/sh
set -eu
APPDIR=${APPDIR:-$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)}
export PATH="$APPDIR/usr/bin:$PATH"
exec "$APPDIR/usr/bin/shellboy-studio-desktop" "$@"
""", encoding="utf-8")
    apprun.chmod(0o755)
    return appdir, entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for path in ("studio-bin", "core-bin", "services", "appimagetool", "out"):
        parser.add_argument(f"--{path}", type=Path, required=True)
    parser.add_argument("--release-tag", required=True)
    parser.add_argument("--notices", type=Path, required=True)
    args = parser.parse_args()
    artifact = artifact_name(args.release_tag)
    output = (args.out / artifact).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise FileExistsError(output)
    with tempfile.TemporaryDirectory(prefix="studio-linux-appimage-") as tmp:
        appdir, entries = app_dir(Path(tmp), args.studio_bin, args.core_bin, args.services)
        notice_payload.copy(args.notices, appdir)
        env = dict(os.environ, ARCH="x86_64", APPIMAGE_EXTRACT_AND_RUN="1", SOURCE_DATE_EPOCH="0")
        subprocess.run([str(args.appimagetool.resolve()), "--no-appstream", str(appdir), str(output)], check=True, env=env)
        if not output.is_file() or not os.access(output, os.X_OK) or output.stat().st_size == 0:
            raise ValueError("appimagetool did not produce an executable AppImage")
        with output.open("rb") as image:
            if image.read(4) != b"\x7fELF":
                raise ValueError("AppImage does not begin with an ELF runtime")
        unpack = Path(tmp) / "unpack"
        unpack.mkdir()
        extracted = subprocess.run([str(output), "--appimage-extract"], cwd=unpack, env=env,
                                   capture_output=True, text=True)
        if extracted.returncode != 0:
            raise ValueError(f"AppImage extraction failed: {extracted.stderr}")
        packaged = unpack / "squashfs-root"
        notice_payload.verify(args.notices, lambda name: (packaged / name).read_bytes())
        if not (packaged / "AppRun").is_file() or not (packaged / "shellboy-studio.desktop").is_file():
            raise ValueError("AppImage is missing its launcher or desktop entry")
        if not (packaged / "usr/bin/shellboy-studio-desktop").is_file() or not (packaged / "usr/bin/shellboy").is_file():
            raise ValueError("AppImage is missing Studio or Core")
        for service_name in entries:
            if not (packaged / service_name).is_file():
                raise ValueError(f"AppImage is missing bundled service {service_name}")
        print(f"packaged {artifact}; bundled Core and services: {', '.join(sorted(entries))}")
    print(output)


if __name__ == "__main__":
    main()
