"""Offline smoke test. Run with python3 test_feed.py."""
import json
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
    assert "https://example.org/b/demo/t/saved" in html and r"\u003c/script>" in html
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
    assert json.loads(run("bookmarks.py", "state"))["bookmarks"]["items"][0]["post"] == post
    assert json.loads(run("bookmarks.py", "feed-state"))["bookmarks"] == {post["id"]: True}
    write("remove.json", [dict(id=4, type="bookmark_remove", data=vote)])
    run("bookmarks.py", "apply", "remove.json")
    assert not read("bookmarks.json")["items"]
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
    run("feed.py", "published")
    assert not {p["id"] for p in selected}.intersection(p["id"] for p in build())


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        check(Path(tmp))
    print("Offline checks passed")
