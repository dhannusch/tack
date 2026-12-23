#!/usr/bin/env python3
"""Sync bookmarks from Tack responses into bookmarks.json and the bookmarks tack state.

Usage:
  python3 bookmarks.py apply RESPONSES.json   # apply new feed_bookmark / bookmark_remove responses
  python3 bookmarks.py state                  # print the next patch for the bookmarks tack ({} when in sync)
  python3 bookmarks.py synced                 # record that Tack accepted that patch
  python3 bookmarks.py feed-state             # print the bookmarks map the feed tack should have
  python3 bookmarks.py status                 # show counts

RESPONSES.json: a JSON list of Tack responses (as returned by read_responses), or of the raw
event payloads. Responses look like {"type": "feed_bookmark", "data": {...}, "created_at": ...}.
Events are applied oldest first. Already-applied responses (same response id) are skipped, so
re-running on an overlapping list is safe.

feed_bookmark   {post_id, category, category_title, action: "bookmark"|"unbookmark", at, post}
bookmark_remove {post_id, action: "unbookmark", at}   (sent by the bookmarks tack)

Each bookmark is its own state key, "bm:<post_id>", so a patch holds only additions and
removals (null). Tack accepts up to 256,000 characters per patch and 1,000,000 per tack.
bookmarks_synced.json remembers what this bookmarks tack already has.
"""
import hashlib, json, os, sys
from datetime import datetime, timezone

ROOT = os.getcwd()
if not os.path.isfile("tacks.json"):
    raise SystemExit("Run setup.py first and change into the data directory")
STORE = os.path.join(ROOT, "bookmarks.json")
SYNCED = os.path.join(ROOT, "bookmarks_synced.json")
PENDING = os.path.join(ROOT, "bookmarks_pending.json")
MAX_PATCH = 100_000   # well under Tack's limit, and small enough for one tool call
MAX_STATE = 900_000   # leaves room for the page's own keys
LEGACY_MAX = 256_000  # the most the single pre-1.1.0 list could hold
BOOKMARK_TYPES = {"feed_bookmark", "bookmark_remove"}


def load_store():
    if os.path.exists(STORE):
        with open(STORE) as f:
            return json.load(f)
    return {"items": [], "applied": [], "updated_at": None}


def save_json(path, value):
    with open(path + ".tmp", "w") as f:
        json.dump(value, f, indent=2, ensure_ascii=False)
    os.replace(path + ".tmp", path)


def save_store(s):
    save_json(STORE, s)


def normalize(r):
    """Return (response_id, type, data, created) or None if not a bookmark response."""
    if not isinstance(r, dict):
        return None
    if "type" in r and r.get("type") in BOOKMARK_TYPES:
        return r.get("id"), r["type"], r.get("data") or {}, r.get("created_at")
    if "data" in r and isinstance(r["data"], dict) and r.get("kind") in BOOKMARK_TYPES:
        return r.get("id"), r["kind"], r["data"], r.get("created_at")
    if r.get("action") in ("bookmark", "unbookmark") and r.get("post_id"):
        return r.get("id"), "feed_bookmark", r, r.get("at")
    return None


def sort_key(ev):
    return ev[0] if ev[0] is not None else 0


def apply(path):
    store = load_store()
    with open(path) as f:
        raw = json.load(f)
    if isinstance(raw, dict):
        raw = raw.get("responses") or raw.get("items") or [raw]
    events = [e for e in (normalize(r) for r in raw) if e]
    events.sort(key=sort_key)
    items = {it["post_id"]: it for it in store["items"]}
    applied = set(store.get("applied", []))
    n = 0
    for rid, typ, d, created in events:
        if rid and rid in applied:
            continue
        pid = str(d.get("post_id") or "")
        if not pid:
            continue
        action = d.get("action") or ("unbookmark" if typ == "bookmark_remove" else "bookmark")
        if action == "bookmark":
            post = d.get("post")
            if not post:
                print(f"skip {pid}: bookmark event has no post snapshot", file=sys.stderr)
                continue
            if pid not in items:
                items[pid] = {
                    "post_id": pid,
                    "category": d.get("category") or post.get("category"),
                    "category_title": d.get("category_title"),
                    "saved_at": d.get("at") or created or datetime.now(timezone.utc).isoformat(),
                    "post": post,
                }
        elif action == "unbookmark":
            items.pop(pid, None)
        if rid:
            applied.add(rid)
        n += 1
    store["items"] = sorted(items.values(), key=lambda it: str(it.get("saved_at") or ""), reverse=True)
    store["applied"] = sorted(applied)
    store["updated_at"] = datetime.now(timezone.utc).isoformat()
    save_store(store)
    print(f"applied {n} bookmark events; {len(store['items'])} bookmarks saved")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def js_length(text):
    """Length as Tack counts it, where most emoji are two characters."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def digest(value):
    return hashlib.sha256(encode(value).encode("utf-8", "surrogatepass")).hexdigest()


def tack_id():
    with open("tacks.json") as f:
        return json.load(f).get("bookmarks")


def load_synced():
    """What the bookmarks tack holds. Empty for a new tack, so everything is sent once."""
    if os.path.exists(SYNCED):
        with open(SYNCED) as f:
            s = json.load(f)
        if s.get("tack") == tack_id():
            return s["keys"]
    return {}


def next_patch():
    """Return (patch, the synced keys once Tack accepts it, whether more patches follow)."""
    items = load_store()["items"]
    synced = load_synced()
    want, used = {}, 0
    for it in items:  # newest first
        key = "bm:" + it["post_id"]
        size = js_length(encode({key: it}))
        if used + size > MAX_STATE:
            break
        want[key] = it
        used += size
    after = dict(synced)
    patch = {}
    # Removals first, so they make room.
    for key in synced:
        if key.startswith("bm:") and key not in want:
            patch[key] = None
            del after[key]
    older = len(items) - len(want)
    if older or "bookmarks_older" in synced:
        want["bookmarks_older"] = older or None
    # Drop the old single list once its replacement has arrived, or first if both won't fit.
    legacy = {"bookmarks": None}
    want = {**legacy, **want} if used + LEGACY_MAX > MAX_STATE else {**want, **legacy}
    size = js_length(encode(patch))
    for key, value in want.items():
        mark = digest(value)
        if synced.get(key) == mark:
            continue
        cost = js_length(encode({key: value}))
        if patch and size + cost > MAX_PATCH:
            return patch, after, True
        patch[key] = value
        after[key] = mark
        size += cost
    return patch, after, False


def state():
    patch, after, more = next_patch()
    save_json(PENDING, {"tack": tack_id(), "keys": after})
    print(encode(patch))
    if patch:
        print("After set_state succeeds, run: bookmarks.py synced" + (", then state again for the next patch" if more else ""), file=sys.stderr)


def synced():
    if not os.path.exists(PENDING):
        raise SystemExit("Nothing to record. Run bookmarks.py state first")
    os.replace(PENDING, SYNCED)
    print("recorded; more to send" if next_patch()[0] else "recorded; bookmarks in sync")


def feed_state_payload():
    """Only posts the feed can be showing, plus recent saves in case a publish is still pending."""
    items = load_store()["items"]
    shown = set()
    if os.path.exists("feed.json"):
        with open("feed.json") as f:
            shown = {p["id"] for c in json.load(f)["categories"] for p in c["posts"]}
    return {"bookmarks": {it["post_id"]: True for i, it in enumerate(items) if i < 100 or it["post_id"] in shown}}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "apply":
        apply(sys.argv[2])
    elif cmd == "state":
        state()
    elif cmd == "synced":
        synced()
    elif cmd == "feed-state":
        print(json.dumps(feed_state_payload(), ensure_ascii=False))
    else:
        s = load_store()
        print(f"{len(s['items'])} bookmarks; updated {s.get('updated_at')}")
