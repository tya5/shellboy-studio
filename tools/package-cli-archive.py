#!/usr/bin/env python3
"""Assemble the documented CLI release archive from staged build inputs."""
import os
from pathlib import Path
import shutil
import tarfile
import zipfile

import desktop_services
import notice_payload


def main():
    name = f"shellboy-studio-{os.environ['RELEASE_TAG']}-{os.environ['RELEASE_TARGET']}"
    stage = Path('package') / name
    stage.mkdir(parents=True)
    executable = os.environ['RELEASE_EXECUTABLE']
    shutil.copy2(Path('target') / os.environ['RELEASE_TARGET'] / 'release' / executable, stage / executable)
    services = Path(os.environ['PICKER_STAGE'])
    picker = desktop_services.picker_name(os.environ['RELEASE_TARGET'])
    for file in (picker, 'shellboy-services-LICENSE'):
        shutil.copy2(services / file, stage / file)
    for file in ('LICENSE', 'README.md', 'AGENTS.md'):
        shutil.copy2(file, stage / file)
    notice_payload.copy(os.environ['NOTICE_DIR'], stage)
    shutil.copytree('docs', stage / 'docs')
    output = Path('dist')
    output.mkdir()
    archive = output / f"{name}.{os.environ['RELEASE_ARCHIVE']}"
    if os.environ['RELEASE_ARCHIVE'] == 'zip':
        with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as zipped:
            for path in sorted(stage.rglob('*')):
                if path.is_file():
                    zipped.write(path, path.relative_to(stage.parent))
    else:
        with tarfile.open(archive, 'w:gz') as tar:
            tar.add(stage, arcname=name)


if __name__ == '__main__':
    main()
