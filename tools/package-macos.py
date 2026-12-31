"""Build-only macOS app packaging. Never tags, publishes, or runs the launcher."""
import argparse
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
import tomllib

import desktop_services
import notice_payload

TARGET = "aarch64-apple-darwin"
BRAND_ICON = Path(__file__).resolve().parents[1] / "web/app/public/brand/studio-teal-512.png"
ICONSET_SIZES = ((16, 16), (16, 32), (32, 32), (32, 64), (128, 128),
                 (128, 256), (256, 256), (256, 512), (512, 512), (512, 1024))


def make_icns(resources):
    """Build the standard macOS iconset from the existing 512px brand artwork."""
    with tempfile.TemporaryDirectory(prefix="studio-iconset-") as tmp:
        iconset = Path(tmp) / "AppIcon.iconset"
        iconset.mkdir()
        for logical, pixels in ICONSET_SIZES:
            suffix = "@2x" if pixels == logical * 2 else ""
            output = iconset / f"icon_{logical}x{logical}{suffix}.png"
            subprocess.run(["sips", "-z", str(pixels), str(pixels), str(BRAND_ICON), "--out", str(output)], check=True, capture_output=True)
        output = resources / "AppIcon.icns"
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(output)], check=True, capture_output=True)
    if not output.is_file() or output.read_bytes()[:4] != b"icns":
        raise ValueError("iconutil did not produce a macOS icon")
    return output


def app_name(version, studio, core, release):
    if release:
        if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", version):
            raise ValueError("expected stable Studio version tag")
        return f"shellboy-studio-desktop-{version}-{TARGET}.zip"
    if not all(re.fullmatch(r"[0-9a-f]{40}", sha) for sha in (studio, core)):
        raise ValueError("candidate requires full Studio and Core SHAs")
    return f"shellboy-studio-desktop-candidate-{studio}-core-{core}-{TARGET}.zip"


def stage(root, studio_bin, core_bin, version, studio, core, release, services):
    contents = root / "Shellboy Studio.app" / "Contents"
    (contents / "MacOS").mkdir(parents=True)
    (contents / "Resources/bin").mkdir(parents=True)
    for source, target in [(studio_bin, contents / "MacOS/shellboy-studio"), (core_bin, contents / "Resources/bin/shellboy")]:
        if not source.is_file() or not os.access(source, os.X_OK):
            raise ValueError("bundle input must be executable")
        shutil.copy2(source, target)
    for name, source in desktop_services.package_entries(services, TARGET, "Resources/bin/", "Resources/").items():
        target = contents / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
    make_icns(contents / "Resources")
    plist = {
        "CFBundleIconFile": "AppIcon.icns",
        "CFBundleExecutable": "shellboy-studio", "CFBundleIdentifier": "io.github.tya5.shellboy-studio" + ("" if release else ".candidate"),
        "CFBundleName": "Shellboy Studio", "CFBundleDisplayName": "Shellboy Studio" if release else "Shellboy Studio (Candidate)",
        "CFBundlePackageType": "APPL", "CFBundleShortVersionString": version.lstrip("v"),
        "CFBundleVersion": version.lstrip("v"), "LSUIElement": True, "LSMinimumSystemVersion": "14.0",
        "ShellboyStudioRevision": studio, "ShellboyCoreRevision": core, "ShellboyCandidate": not release,
    }
    (contents / "Info.plist").write_bytes(plistlib.dumps(plist))
    return contents.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("studio-bin", "core-bin", "services", "out"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument("--release", action="store_true")
    parser.add_argument("--notices", type=Path, required=True)
    args = parser.parse_args()
    manifest = tomllib.loads(Path("Cargo.toml").read_text())
    version = manifest["package"]["version"]
    core = manifest["dependencies"]["shellboy"]["rev"]
    studio = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    version = "v" + version
    name = app_name(version, studio, core, args.release)
    args.out.mkdir(parents=True, exist_ok=True)
    archive = (args.out / name).resolve()
    with tempfile.TemporaryDirectory(prefix="studio-macos-app-") as tmp:
        root = Path(tmp)
        app = stage(root, args.studio_bin, args.core_bin, version, studio, core, args.release, args.services)
        notice_payload.copy(args.notices, app / "Contents/Resources")
        subprocess.run(["codesign", "--force", "--sign", "-", str(app)], check=True)
        subprocess.run(["ditto", "-c", "-k", "--keepParent", str(app), str(archive)], check=True)
        unpack = root / "unpack"
        subprocess.run(["ditto", "-x", "-k", str(archive), str(unpack)], check=True)
        assert [p.name for p in unpack.iterdir()] == [app.name]
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(unpack / app.name)], check=True)
        contents = unpack / app.name / "Contents"
        notice_payload.verify(args.notices, lambda name: (contents / "Resources" / name).read_bytes())
        assert (contents / "Info.plist").read_bytes() == (app / "Contents/Info.plist").read_bytes()
        assert plistlib.loads((contents / "Info.plist").read_bytes())["CFBundleIconFile"] == "AppIcon.icns"
        assert (contents / "Resources/AppIcon.icns").read_bytes()[:4] == b"icns"
        for name, source in desktop_services.package_entries(args.services, TARGET, "Resources/bin/", "Resources/").items():
            target = contents / name
            assert target.read_bytes() == source.read_bytes()
            if name.startswith("Resources/bin/"):
                assert os.access(target, os.X_OK)
        for source, target in [(args.studio_bin, contents / "MacOS/shellboy-studio"), (args.core_bin, contents / "Resources/bin/shellboy")]:
            assert target.is_file() and os.access(target, os.X_OK)
            assert target.read_bytes() == (app / target.relative_to(unpack / app.name)).read_bytes()
            assert subprocess.check_output([target, "--version"]) == subprocess.check_output([source, "--version"])
    print(archive.name)


if __name__ == "__main__":
    main()
