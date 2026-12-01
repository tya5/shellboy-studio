#!/usr/bin/env python3
"""Exercise Linux AppDir assembly using synthetic, non-executable fixtures."""
from pathlib import Path
import runpy
import tempfile

import desktop_services

package = runpy.run_path(str(Path(__file__).with_name("package-linux.py")))


def main():
    with tempfile.TemporaryDirectory(prefix="studio-linux-package-") as temp:
        root = Path(temp)
        studio = root / "shellboy-studio-desktop"
        core = root / "shellboy"
        studio.write_bytes(b"synthetic studio")
        core.write_bytes(b"synthetic core")
        studio.chmod(0o755)
        core.chmod(0o755)
        services = root / "services"
        (services / "bin").mkdir(parents=True)
        for name in ("shellboy-acp", "shellboy-editor", "shellboy-mcp", "shellboy-extra"):
            path = services / "bin" / name
            path.write_bytes(b"synthetic service")
            path.chmod(0o755)
        (services / "LICENSE").write_text("fixture license", encoding="utf-8")
        (services / "recipes" / "fixture").mkdir(parents=True)
        (services / "recipes" / "fixture" / "SKILL.md").write_text("fixture recipe", encoding="utf-8")
        appdir, entries = package["app_dir"](root, studio, core, services)
        assert (appdir / "AppRun").stat().st_mode & 0o111
        assert (appdir / "shellboy-studio.desktop").is_file()
        assert (appdir / "shellboy-studio.png").read_bytes() == package["BRAND_ICON"].read_bytes()
        assert (appdir / "usr/bin/shellboy-studio-desktop").read_bytes() == studio.read_bytes()
        assert (appdir / "usr/bin/shellboy").read_bytes() == core.read_bytes()
        assert "usr/bin/shellboy-acp" in entries
        assert "usr/bin/shellboy-editor" in entries
        assert "usr/bin/shellboy-mcp" in entries
        assert "usr/recipes/fixture/SKILL.md" in entries
        missing = root / "missing-services"
        (missing / "bin").mkdir(parents=True)
        (missing / "bin/shellboy-acp").write_bytes(b"only one tool")
        (missing / "LICENSE").write_text("fixture license", encoding="utf-8")
        try:
            package["app_dir"](root / "bad", studio, core, missing)
        except ValueError as error:
            assert "missing required tools" in str(error)
        else:
            raise AssertionError("incomplete service bundle accepted")
    assert package["artifact_name"]("v1.2.3") == "shellboy-studio-desktop-v1.2.3-x86_64.AppImage"
    for invalid in ("v1.2", "candidate-main", "v1.2.3;touch bad"):
        try:
            package["artifact_name"](invalid)
        except ValueError:
            pass
        else:
            raise AssertionError(f"invalid artifact name accepted: {invalid}")
    print("Linux package AppDir: synthetic file/layout checks passed")


if __name__ == "__main__":
    main()
