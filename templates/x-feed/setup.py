"""Initialize a private feed directory without replacing existing files."""
import shutil
import sys
from pathlib import Path

if len(sys.argv) != 2:
    raise SystemExit("Usage: python3 setup.py DATA_DIRECTORY")
root = Path(sys.argv[1]).expanduser().resolve()
template = Path(__file__).resolve().parent
if template in (root, *root.parents):
    raise SystemExit("Choose a private directory outside the template")
root.mkdir(mode=0o700, parents=True, exist_ok=True)
(root / "raw").mkdir(exist_ok=True)
for source in (template / "defaults").glob("*.json"):
    target = root / source.name
    if not target.exists():
        shutil.copyfile(source, target)
        print("Created", target)
