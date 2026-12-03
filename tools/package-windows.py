#!/usr/bin/env python3
"""Build and inspect a Windows x64 desktop ZIP."""
import argparse
from pathlib import Path
import re
import struct
from zipfile import ZIP_DEFLATED, ZipFile

import desktop_services
import notice_payload

TARGET = "x86_64-pc-windows-msvc"


def check_pe(data, subsystem):
    if not data.startswith(b"MZ") or len(data) < 64:
        raise ValueError("missing DOS header")
    pe, = struct.unpack_from("<I", data, 60)
    if pe + 94 > len(data) or data[pe:pe + 6] != b"PE\x00\x00\x64\x86":
        raise ValueError("not an x64 Windows PE executable")
    if (struct.unpack_from("<H", data, pe + 24)[0], struct.unpack_from("<H", data, pe + 92)[0]) != (0x20B, subsystem):
        raise ValueError("wrong PE format or Windows subsystem")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for ref in ("studio", "core"):
        parser.add_argument(f"--{ref}", required=True)
    for path in ("studio-bin", "core-bin", "services", "out"):
        parser.add_argument(f"--{path}", required=True, type=Path)
    parser.add_argument("--release-tag")
    parser.add_argument("--notices", type=Path, required=True)
    args = parser.parse_args()
    if not all(re.fullmatch("[0-9a-f]{40}", ref) for ref in (args.studio, args.core)):
        parser.error("exact Studio and Core SHAs are required")
    if args.release_tag is not None and not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", args.release_tag):
        parser.error("expected stable Studio version tag")
    entries = {"Shellboy Studio.exe": args.studio_bin, "shellboy.exe": args.core_bin,
               "README.txt": Path("docs/guides/windows-desktop.txt")}
    services = desktop_services.package_entries(args.services, TARGET, "", "")
    entries.update(services)
    entries.update(notice_payload.entries(args.notices))
    args.out.mkdir(parents=True, exist_ok=True)
    build = args.release_tag or f"candidate-{args.studio}-core-{args.core}"
    path = args.out / f"shellboy-studio-desktop-{build}-x86_64-pc-windows-msvc.zip"
    with ZipFile(path, "x", ZIP_DEFLATED) as archive:
        for name, source in entries.items():
            archive.write(source, name)
    try:
        with ZipFile(path) as archive:
            if archive.namelist() != list(entries) or archive.testzip() is not None:
                raise ValueError("bad desktop ZIP layout or CRC")
            notice_payload.verify(args.notices, archive.read)
            check_pe(archive.read("Shellboy Studio.exe"), 2)
            check_pe(archive.read("shellboy.exe"), 3)
            for name in services:
                if desktop_services.is_tool(name, TARGET):
                    check_pe(archive.read(name), 3)
    except Exception:
        path.unlink()
        raise
    print(path)


if __name__ == "__main__":
    main()
