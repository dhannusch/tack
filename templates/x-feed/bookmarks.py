#!/usr/bin/env python3
"""Sync bookmarks from Tack responses into bookmarks.json and the bookmarks tack state.

Usage:
  python3 bookmarks.py apply RESPONSES.json   # apply new feed_bookmark / bookmark_remove responses
  python3 bookmarks.py state                  # print the state payload for the bookmarks tack
  python3 bookmarks.py feed-state             # print the bookmarks map the feed tack should have
  python3 bookmarks.py status                 # show counts

RESPONSES.json: a JSON list of Tack responses (as returned by read_responses), or of the raw
event payloads. Responses look like {"type": "feed_bookmark", "data": {...}, "created_at": ...}.
Events are applied oldest first. Already-applied responses (same response id) are skipped, so
re-running on an overlapping list is safe.

feed_bookmark   {post_id, category, category_title, action: "bookmark"|"unbookmark", at, post}
bookmark_remove {post_id, action: "unbookmark", at}   (sent by the bookmarks tack)
"""
import json, os, sys
from datetime import datetime, timezone

ROOT = os.getcwd()
if not os.path.isfile("tacks.json"):
    raise SystemExit("Run setup.py first and change into the data directory")
STORE = os.path.join(ROOT, "bookmarks.json")
BOOKMARK_TYPES = {"feed_bookmark", "bookmark_remove"}


def load_store():
    if os.path.exists(STORE):
        with open(STORE) as f:
            return json.load(f)
    return {"items": [], "applied": [], "updated_at": None}


def save_store(s):
    with open(STORE + ".tmp", "w") as f:
        json.dump(s, f, indent=2, ensure_ascii=False)
    os.replace(STORE + ".tmp", STORE)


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


def state_payload():
    s = load_store()
    return {"bookmarks": {"items": s["items"], "updated_at": s.get("updated_at")}}


def feed_state_payload():
    s = load_store()
    return {"bookmarks": {it["post_id"]: True for it in s["items"]}}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "apply":
        apply(sys.argv[2])
    elif cmd == "state":
        print(json.dumps(state_payload(), ensure_ascii=False))
    elif cmd == "feed-state":
        print(json.dumps(feed_state_payload(), ensure_ascii=False))
    else:
        s = load_store()
        print(f"{len(s['items'])} bookmarks; updated {s.get('updated_at')}")
