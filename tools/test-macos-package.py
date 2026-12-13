"""Owner-free checks for desktop archive names and bundle contents."""
import os
from pathlib import Path
import plistlib
import runpy
import tempfile
import unittest
from unittest.mock import patch

package = runpy.run_path(str(Path(__file__).with_name("package-macos.py")))


class MacosPackage(unittest.TestCase):
    def test_names_and_bundle_metadata(self):
        studio, core = "a" * 40, "b" * 40
        for release in (False, True):
            with self.subTest(release=release), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                binaries = [root / "studio", root / "core"]
                for binary in binaries:
                    binary.write_text(f"fixture-{binary.name}")
                    binary.chmod(0o755)
                services = root / "services"
                (services / "bin").mkdir(parents=True)
                tool = services / "bin/shellboy-fixture"
                tool.write_text("fixture-tool")
                tool.chmod(0o755)
                picker = services / "bin/shellboy-path-picker"
                picker.write_text("fixture-picker")
                picker.chmod(0o755)
                (services / "LICENSE").write_text("fixture-license")
                recipe = services / "recipes/demo/SKILL.md"
                recipe.parent.mkdir(parents=True)
                recipe.write_text("[companion](../../docs/companion.md)")
                companion = services / "docs/companion.md"
                companion.parent.mkdir()
                companion.write_text("fixture-companion")
                def fake_run(args, **kwargs):
                    output = Path(args[-1])
                    if args[0] == "sips":
                        output.write_bytes(b"PNG fixture")
                    else:
                        output.write_bytes(b"icns fixture")
                    return None
                with patch.object(package["subprocess"], "run", side_effect=fake_run):
                    app = package["stage"](root, *binaries, "v0.3.0", studio, core, release, services)
                name = package["app_name"]("v0.3.0", studio, core, release)
                self.assertEqual(name, ("shellboy-studio-desktop-v0.3.0" if release else
                    f"shellboy-studio-desktop-candidate-{studio}-core-{core}") + "-aarch64-apple-darwin.zip")
                self.assertEqual(app.name, "Shellboy Studio.app")
                contents = app / "Contents"
                team = contents / "Resources/bin/shellboy-fixture"
                self.assertTrue(os.access(team, os.X_OK))
                self.assertEqual(team.read_text(), "fixture-tool")
                self.assertEqual((contents / "Resources/bin/shellboy-path-picker").read_text(), "fixture-picker")
                packaged_recipe = contents / "Resources/recipes/demo/SKILL.md"
                link = packaged_recipe.read_text().split("](")[1].removesuffix(")")
                self.assertEqual((packaged_recipe.parent / link).read_text(), "fixture-companion")
                info = plistlib.loads((contents / "Info.plist").read_bytes())
                self.assertTrue(info["LSUIElement"])
                icon = contents / "Resources" / info["CFBundleIconFile"]
                self.assertTrue(icon.is_file())
                self.assertEqual(icon.read_bytes(), b"icns fixture")
                self.assertEqual(info["ShellboyCandidate"], not release)
                self.assertEqual(info["ShellboyCoreRevision"], core)
                for source, path in zip(binaries, ("MacOS/shellboy-studio", "Resources/bin/shellboy")):
                    target = contents / path
                    self.assertTrue(os.access(target, os.X_OK))
                    self.assertEqual(target.read_bytes(), source.read_bytes())


if __name__ == "__main__":
    unittest.main()
