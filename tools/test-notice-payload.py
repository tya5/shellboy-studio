"""Create conspicuously synthetic inputs for non-release packaging checks."""
from pathlib import Path
import sys

from notice_payload import FILES

root = Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)
for name in FILES:
    (root / name).write_text(f'<!doctype html><p>TEST FIXTURE ONLY: {name}</p>\n', encoding='utf-8')
