#!/usr/bin/env bash
# Shared Linux artifact build and smoke, invoked from the Studio repository root.
set -euo pipefail
studio_bin=$1
core_bin=$2
release_tag=$3
notices=$4
shift 4
target=x86_64-unknown-linux-gnu
tool="$RUNNER_TEMP/appimagetool"
services="$RUNNER_TEMP/studio-services"

curl --fail --location --retry 3 --output "$tool" \
  https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage
echo "e8c1169c4af66c3184d7ee110713d4be04befe671fa358e2c1591ee840553b03  $tool" | sha256sum --check
chmod +x "$tool"
python3 tools/desktop_services.py "$target" "$services" "$@"
sudo apt-get update
sudo apt-get install -y libfuse2

# Keep output relative in both callers: the packager must resolve it before extraction.
python3 tools/package-linux.py --studio-bin "$studio_bin" --core-bin "$core_bin" \
  --services "$services" --appimagetool "$tool" --out dist --release-tag "$release_tag" --notices "$notices"
python3 tools/test-linux-desktop.py "dist/shellboy-studio-desktop-$release_tag-x86_64.AppImage"
