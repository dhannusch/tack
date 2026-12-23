"""Build two standalone Tack pages in the current feed directory."""
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

sys.dont_write_bytecode = True  # keep the template checkout clean
from feed import PAGES, load, page_mark

template = Path(__file__).resolve().parent
ids = json.loads(Path("tacks.json").read_text())
origin = urlsplit(ids["origin"])
if (origin.scheme != "https" or not origin.hostname or origin.username is not None
        or origin.path.strip("/") or origin.query or origin.fragment):
    raise SystemExit("Set origin in tacks.json to the HTTPS Tack app origin")
for key in ("board", "feed", "bookmarks"):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", ids[key]):
        raise SystemExit(f"Set {key} in tacks.json")
if ids["feed"] == ids["bookmarks"]:
    raise SystemExit("The two tack IDs must differ")
base = f"https://{origin.netloc}/b/{ids['board']}/t/"
feed = json.loads(Path("feed.json").read_text())
categories = [{k: c[k] for k in ("id", "title", "subtitle")} for c in feed["categories"]]


def encode(value):
    # Keep post text inside the script, including literal closing tags.
    return json.dumps(value, ensure_ascii=True).replace("<", "\\u003c")


def render(page, output, link, data=None):
    html = (template / page).read_text()
    html = html.replace("__STYLE__", (template / "style.css").read_text())
    html = html.replace("__RENDERER__", (template / "post.js").read_text())
    html = html.replace("__LINK__", encode(base + ids[link]))
    Path(output).write_text(html.replace("__DATA__", encode(data)))


render("template.html", "index.html", "bookmarks")
render("bookmarks.html", "bookmarks.published.html", "feed", categories)

# feed.json carries the posts. The pages only need sending when they differ from the last publish.
sent = load("published.json", {})
print(f"Send feed.json to Your feed ({Path('feed.json').stat().st_size} bytes)")
for page, tack in PAGES.items():
    if sent.get(page) == page_mark(page, tack):
        print(f"Skip {page}: unchanged since the last publish")
    else:
        print(f"Send {page} to {'Your feed' if tack == 'feed' else 'Bookmarks'} ({Path(page).stat().st_size} bytes)")
