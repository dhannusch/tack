"""Offline smoke test. Run with python3 test_feed.py."""
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

template = Path(__file__).resolve().parent


def check(root):
    def run(script, *args):
        return subprocess.check_output(
            [sys.executable, template / script, *args], cwd=root, text=True
        )

    def write(name, value):
        (root / name).write_text(json.dumps(value))

    def read(name):
        return json.loads((root / name).read_text())

    run("setup.py", root)
    write("tacks.json", dict(origin="https://example.org", board="demo", feed="read", bookmarks="saved"))
    now = datetime.now(timezone.utc)
    posts, users = [], []

    def add(hours, text):
        pid = str(len(posts) + 1)
        posts.append(dict(id=pid, author_id=pid, text=text, created_at=(now - timedelta(hours=hours)).isoformat(),
                          public_metrics={"like_count": 10000 if hours >= 36 else 20}))
        users.append(dict(id=pid, username="sample" + pid))

    add(1, "Longhorns football injury report </script>")
    add(35, "Texas basketball wins away game")
    add(4, "New recruit committed to Texas football")
    add(36, "Longhorns transfer portal signings news")
    add(2, "Codex update for editing documents")
    add(48, "Gemini agents can plan a hiking route")
    add(49, "Claude Code introduces keyboard shortcuts")
    add(3, "DeepMind announces a new safety program")
    add(5, "Bootstrapped founder shares revenue figures")
    write("raw/home.json", dict(data=posts, includes={"users": users}))

    def build():
        print(run("feed.py", "build", "--now", now.isoformat()).strip())
        return [p for c in read("feed.json")["categories"] for p in c["posts"]]

    selected = build()
    assert [p["id"] for p in selected if p["category"] == "consumer_ai"] == ["5", "6"]
    assert {p["id"] for p in selected} == set("1235689")
    print(run("inline.py").strip())
    html = (root / "index.html").read_text()
    assert "https://example.org/b/demo/t/saved" in html and 'fetch("feed.json")' in html
    assert "__" not in re.sub(r"__all|__tack", "", html) and "injury report" not in html
    assert "https://example.org/b/demo/t/read" in (root / "bookmarks.published.html").read_text()
    post = selected[0]
    vote = dict(post_id=post["id"], category=post["category"], author=post["handle"], text=post["text"])
    events = [
        dict(id=1, type="feed_feedback", data=dict(vote, action="like")),
        dict(id=2, type="feed_bookmark", data=dict(vote, action="bookmark", post=post)),
        dict(id=3, type="feed_refresh_request", data={}),
    ]
    write("events.json", events)
    for _ in range(2):
        run("feed.py", "feedback", "events.json")
        run("bookmarks.py", "apply", "events.json")
        run("setup.py", root)
    liked = read("taste.json")
    assert len(liked["feedback_log"]) == 1 and liked["authors"][post["handle"]] == 0.5
    patch = json.loads(run("bookmarks.py", "state"))
    assert patch["bm:" + post["id"]]["post"] == post and patch["bookmarks"] is None
    run("bookmarks.py", "synced")
    assert json.loads(run("bookmarks.py", "state")) == {}
    assert json.loads(run("bookmarks.py", "feed-state"))["bookmarks"] == {post["id"]: True}
    write("remove.json", [dict(id=4, type="bookmark_remove", data=vote)])
    run("bookmarks.py", "apply", "remove.json")
    assert not read("bookmarks.json")["items"]
    assert json.loads(run("bookmarks.py", "state")) == {"bm:" + post["id"]: None}
    for action, weight in [("dislike", -0.5), ("clear", 0), ("sent", 1.0)]:
        write("vote.json", [dict(vote, action=action)])
        run("feed.py", "feedback", "vote.json")
        assert read("taste.json")["authors"].get(post["handle"], 0) == weight
    sent = read("taste.json")
    assert liked["keywords"] and sent["keywords"] == {w: 2 * v for w, v in liked["keywords"].items()}
    assert liked["categories"][post["category"]] == dict(likes=1, dislikes=0, weight=1.05)
    assert sent["categories"][post["category"]] == dict(likes=2, dislikes=0, weight=1.10)
    assert sent["liked_posts"] == liked["liked_posts"] == [post["id"]]
    assert not sent["disliked_posts"]
    assert "Send index.html" in run("inline.py")
    run("feed.py", "published")
    pages = run("inline.py")
    assert "Send feed.json" in pages and "Skip index.html" in pages and "Skip bookmarks.published.html" in pages
    assert not {p["id"] for p in selected}.intersection(p["id"] for p in build())


class Feed:
    """A throwaway data directory with helpers."""

    def __init__(self, root):
        self.root = root
        self.now = datetime.now(timezone.utc)
        self.posts, self.users = [], []
        self.run("setup.py", root)
        self.write("tacks.json", dict(origin="https://example.org", board="demo", feed="read", bookmarks="saved"))

    def run(self, script, *args, ok=True):
        p = subprocess.run([sys.executable, template / script, *args], cwd=self.root, text=True, capture_output=True)
        assert (p.returncode == 0) == ok, p.stderr
        self.err = p.stderr
        return p.stdout

    def write(self, name, value):
        (self.root / name).write_text(json.dumps(value))

    def read(self, name):
        return json.loads((self.root / name).read_text())

    def add(self, text, likes=100, handle=None, hours=1):
        pid = str(len(self.posts) + 1)
        self.posts.append(dict(id=pid, author_id=pid, text=text, public_metrics={"like_count": likes},
                               created_at=(self.now - timedelta(hours=hours)).isoformat()))
        self.users.append(dict(id=pid, username=handle or "user" + pid))
        return pid

    def build(self):
        self.write("raw/home.json", dict(data=self.posts, includes={"users": self.users}))
        self.report = json.loads(self.run("feed.py", "build", "--now", self.now.isoformat()))
        return {c["id"]: c["posts"] for c in self.read("feed.json")["categories"]}


WORDS = "amber birch cedar dahlia ember fjord garnet harbor indigo juniper kelp lantern meadow nectar orchid".split()
TOPICS = {
    "longhorns": "Longhorns recruiting news {}",
    "consumer_ai": "Codex update {}",
    "ai_news": "DeepMind announces {}",
    "entrepreneurship": "Bootstrapped founder revenue {}",
}


def unique(i):
    n = len(WORDS)
    return " ".join(WORDS[(i * k + k * k) % n] + str(i) for k in (1, 2, 4, 7))


def fill_defaults(feed, each=8):
    for text in TOPICS.values():
        for i in range(each):
            feed.add(text.format(unique(len(feed.posts))), likes=5000)


def check_new_topic(root):
    feed = Feed(root)
    fill_defaults(feed)
    for i in range(10):
        feed.add("Cycling club ride " + unique(100 + i), likes=3)
    feed.add("Codex fix " + unique(200), likes=3)
    before = feed.build()
    assert {k: len(v) for k, v in before.items()} == dict.fromkeys(TOPICS, 5)

    cats = feed.read("categories.json")
    cycling = dict(id="cycling", title="Local cycling", subtitle="", require_any=["cycling"], keywords={"cycling": 1}, boost_authors=[])
    cats["categories"].append(cycling)
    feed.write("categories.json", cats)
    assert not feed.build()["cycling"]
    assert feed.report["low_likes"]["cycling"] == 10 and "cycling: no posts shown" in feed.err

    cycling["min_likes"] = 0
    feed.write("categories.json", cats)
    shown = feed.build()
    assert len(shown["cycling"]) == 2 and feed.report["total"] == 20
    assert feed.report["matched"]["cycling"] == 10
    assert feed.report["low_likes"]["consumer_ai"] == 1  # other topics keep the global bar

    # A reserve that a quiet topic can't use goes back to the others.
    cycling["require_any"] = ["velodrome"]
    feed.write("categories.json", cats)
    assert feed.build()["cycling"] == [] and feed.report["total"] == 20


def check_limits(root):
    feed = Feed(root)
    fill_defaults(feed, each=12)
    assert "total=20 per_category=5" in feed.run("feed.py", "limits")
    before = feed.read("categories.json")
    assert "Up to 30 posts" in feed.run("feed.py", "limits", "total=30")
    assert feed.read("categories.json")["limits"]["per_category"] == 8
    feed.build()
    assert feed.report["total"] == 30
    feed.run("feed.py", "limits", "total=6")
    assert min(len(v) for v in feed.build().values()) >= 1 and feed.report["total"] == 6
    feed.run("feed.py", "limits", "total=2")
    feed.build()
    assert feed.report["total"] == 2
    feed.run("feed.py", "limits", "total=40", "per_category=3")
    feed.build()
    assert feed.report["total"] == 12
    feed.run("feed.py", "limits", "total=20", "per_category=5")
    assert feed.read("categories.json") == before
    for bad in ("total=0", "total=101", "total=many", "min_score=1", "20"):
        feed.run("feed.py", "limits", bad, ok=False)
    assert feed.read("categories.json") == before


def check_ratings(root):
    feed = Feed(root)
    links = ["https://t.co/abcd1234", "http://example.com/story/path", "www.example.net/page", "pic.twitter.com/xyz12345", "https"]
    feed.write("votes.json", [dict(post_id="x" + str(i), author="someone", action="dislike", text="Dull gadget " + link)
                              for i, link in enumerate(links)])
    feed.run("feed.py", "feedback", "votes.json")
    assert feed.read("taste.json")["keywords"] == {"dull": -0.5, "gadget": -0.5}

    # Weights learned from links by older versions go away on the next replay.
    taste = feed.read("taste.json")
    taste["keywords"]["https"] = -1
    feed.write("taste.json", taste)
    feed.write("votes.json", [])
    feed.run("feed.py", "feedback", "votes.json")
    assert "https" not in feed.read("taste.json")["keywords"]

    plain = feed.add("DeepMind announces a turbine program", handle="PlainLab")
    linked = feed.add("OpenAI unveils satellite research https://t.co/abcd1234", handle="LinkLab")
    known = feed.add("Mistral announces compact weights", handle="MistralAI")
    posts = {p["id"]: p for p in feed.build()["ai_news"]}
    assert "ratings" not in "".join(p["why"] for p in posts.values())
    assert "go-to account for Big AI news" in posts[known]["why"] and posts[known]["why"].startswith("From @MistralAI")
    score = posts[linked]["score"]

    feed.write("votes.json", [dict(post_id="y", author="LinkLab", category="ai_news", action="like", text="Satellite https://t.co/zzzz9999"),
                              dict(post_id="z", author="PlainLab", action="dislike", text="turbine")])
    feed.run("feed.py", "feedback", "votes.json")
    posts = {p["id"]: p for p in feed.build()["ai_news"]}
    assert "your ratings favor @LinkLab, this topic and words like “satellite”" in posts[linked]["why"]
    assert posts[linked]["score"] > score
    assert "favor this topic;" in posts[plain]["why"] and "turbine" not in posts[plain]["why"]


def check_bookmarks(root):
    """Replay patches against the limits in Tack's setState."""
    feed = Feed(root)
    length = lambda v: len(json.dumps(v, ensure_ascii=False, separators=(",", ":")).encode("utf-16-le")) // 2
    state = {"openCats": ["ai_news"]}

    def item(i, size=900):
        return dict(post_id=str(i), category="ai_news", saved_at=f"2026-01-01T00:{i // 60:02}:{i % 60:02}Z",
                    post=dict(id=str(i), text="\U0001f600" * (size // 2)))

    def sync():
        sent = []
        while True:
            patch = json.loads(feed.run("bookmarks.py", "state"))
            if not patch:
                return sent
            assert length(patch) <= 256_000
            for k, v in patch.items():
                state.pop(k, None)
                if v is not None:
                    state[k] = v
            assert length(state) <= 1_000_000
            sent.append(patch)
            feed.run("bookmarks.py", "synced")

    def saved():
        return {k[3:] for k in state if k.startswith("bm:")}

    # Upgrade from 1.0.1: one list in state, no sync record.
    items = [item(i) for i in range(250, 0, -1)]
    state["bookmarks"] = {"items": items}
    feed.write("bookmarks.json", {"items": items, "applied": [], "updated_at": None})
    sent = sync()
    assert len(sent) > 1 and "bookmarks" not in state and len(saved()) == 250
    assert all("bookmarks" not in p for p in sent[:-1])  # the old list stays until its replacement is complete

    # From then on, only the changes.
    feed.write("r.json", [
        dict(id=1, type="feed_bookmark", data=dict(post_id="900", action="bookmark", at="2026-02-01T00:00:00Z", post={"id": "900"})),
        dict(id=2, type="bookmark_remove", data=dict(post_id="7")),
    ])
    feed.run("bookmarks.py", "apply", "r.json")
    json.loads(feed.run("bookmarks.py", "state"))  # not accepted, so it must be offered again
    assert [set(p) for p in sync()] == [{"bm:900", "bm:7"}]
    assert len(saved()) == 250 and "7" not in saved() and state["openCats"] == ["ai_news"]
    assert len(json.loads(feed.run("bookmarks.py", "feed-state"))["bookmarks"]) == 100

    # Past Tack's 1 MB, the newest stay and the page is told about the rest.
    items = [item(i) for i in range(1500, 0, -1)]
    feed.write("bookmarks.json", {"items": items, "applied": [], "updated_at": None})
    sync()
    assert "1500" in saved() and "1" not in saved() and state["bookmarks_older"] == 1500 - len(saved()) > 0
    feed.write("bookmarks.json", {"items": items[:3], "applied": [], "updated_at": None})
    sync()
    assert saved() == {"1500", "1499", "1498"} and "bookmarks_older" not in state

    # A legacy list that can't sit beside its replacement goes first.
    (root / "bookmarks_synced.json").unlink()
    state.clear()
    state["bookmarks"] = {"items": [item(i) for i in range(230)]}
    feed.write("bookmarks.json", {"items": items, "applied": [], "updated_at": None})
    assert "bookmarks" in sync()[0]

    # A replacement tack starts empty and gets everything.
    state.clear()
    feed.write("bookmarks.json", {"items": items[:3], "applied": [], "updated_at": None})
    feed.write("tacks.json", dict(feed.read("tacks.json"), bookmarks="other"))
    sync()
    assert len(saved()) == 3


def check_install(root):
    version = (template / "VERSION").read_text().strip()
    assert f"**Template version {version}**" in (template / "README.md").read_text()
    assert f"\n## {version}\n" in (template / "CHANGELOG.md").read_text()
    feed = Feed(root)
    record = feed.read("template.json")
    assert record["version"] == version and Path(record["template"]) == template
    feed.write("template.json", dict(record, version="0.9.0", template="/old"))
    feed.write("categories.json", {"custom": True})
    assert f"Updated from 0.9.0 to {version}" in feed.run("setup.py", root)
    assert feed.read("template.json") == record and feed.read("categories.json") == {"custom": True}
    (root / "template.json").unlink()
    feed.write("feed.json", {})
    assert "Updated from 1.0.1 or earlier" in feed.run("setup.py", root)

    # The access check and every default search use the same tool, within its limits.
    sources = json.loads((template / "defaults/sources.json").read_text())["sources"]
    searches = [s for s in sources if s["name"] != "home"]
    assert {s["tool"] for s in searches} == {"search_posts_recent"}
    assert "`search_posts_recent`" in (template / "AGENT.md").read_text().split("2. **Ask once")[0]
    assert all(len(s["query"]) <= 512 for s in searches)
    accounts = [(s["name"], set(re.findall(r"from:(\w+)", s["query"].split(")")[0]))) for s in searches]
    accounts = [a for a in accounts if len(a[1]) > 3]
    assert not [(a, b) for a, x in accounts for b, y in accounts if a != b and x <= y]


if __name__ == "__main__":
    for test in (check, check_new_topic, check_limits, check_ratings, check_bookmarks, check_install):
        with TemporaryDirectory() as tmp:
            test(Path(tmp).resolve())
    print("Offline checks passed")
