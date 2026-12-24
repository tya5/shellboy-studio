"""Stage and verify the exact notice and package list bytes shared by Studio release packages."""
from pathlib import Path
import shutil

from notice_packages import FILE as PACKAGES

STUDIO = 'THIRD-PARTY-NOTICES.html'
CORE = 'shellboy-core-THIRD-PARTY-NOTICES.html'
SERVICES = 'shellboy-services-THIRD-PARTY-NOTICES.html'
# PACKAGES: the package list over Studio, Core and Services (Studio #622), shipped beside the notices.
FILES = (STUDIO, CORE, SERVICES, PACKAGES)


def entries(directory):
    directory = Path(directory)
    result = {name: directory / name for name in FILES}
    for path in result.values():
        if not path.is_file() or path.stat().st_size == 0:
            raise ValueError(f'Missing release notice: {path}')
    return result


def copy(directory, destination):
    for name, path in entries(directory).items():
        shutil.copyfile(path, destination / name)


def verify(directory, read):
    for name, path in entries(directory).items():
        if read(name) != path.read_bytes():
            raise ValueError(f'Packaged notice differs from release input: {name}')
