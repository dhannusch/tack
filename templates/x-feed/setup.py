"""Initialize or upgrade a private feed directory without replacing existing settings."""
import json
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

# Record what this feed runs on, so later sessions can find the template and spot updates.
version = (template / "VERSION").read_text().strip()
record = root / "template.json"
previous = None
if record.exists():
    previous = json.loads(record.read_text()).get("version")
elif (root / "feed.json").exists():
    previous = "1.0.1 or earlier"
record.write_text(json.dumps({
    "name": "x-feed",
    "version": version,
    "template": str(template),
    "source": "https://github.com/dhannusch/tack/tree/main/templates/x-feed",
}, indent=2) + "\n")
if previous and previous != version:
    print(f"Updated from {previous} to {version}. See {template / 'CHANGELOG.md'}")
else:
    print(f"Finite X feed {version} in {root}")
