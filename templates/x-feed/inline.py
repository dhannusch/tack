"""Build two standalone Tack pages in the current feed directory."""
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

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


def render(page, output, link, data):
    html = (template / page).read_text()
    html = html.replace("__STYLE__", (template / "style.css").read_text())
    html = html.replace("__RENDERER__", (template / "post.js").read_text())
    html = html.replace("__LINK__", encode(base + ids[link]))
    Path(output).write_text(html.replace("__DATA__", encode(data)))
    print("Built", output)


render("template.html", "index.html", "bookmarks", feed)
render("bookmarks.html", "bookmarks.published.html", "feed", categories)
