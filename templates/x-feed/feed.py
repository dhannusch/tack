#!/usr/bin/env python3
"""Finite X feed selector. Deterministic: no model calls.

Usage:
  python3 feed.py build [--now ISO]      # raw/*.json -> feed.json (+ candidates.json)
  python3 feed.py feedback FILE.json     # apply like/dislike/sent-in feedback to taste.json

  python3 feed.py published              # mark verified feed IDs seen and pages as published
  python3 feed.py limits [total=N] [per_category=N]   # show or change how many posts a feed holds

feedback FILE.json: [{"post_id": "...", "category": "...", "author": "handle", "action": "like"|"dislike"|"sent"}]
"""
import hashlib, json, math, re, sys, glob, os, html
from datetime import datetime, timezone

ROOT = os.getcwd()
if not os.path.isfile("taste.json"):
    raise SystemExit("Run setup.py first and change into the data directory")

def load(name, default=None):
    p = os.path.join(ROOT, name)
    if not os.path.exists(p):
        return default
    with open(p) as f:
        return json.load(f)

def save(name, obj, compact=False):
    with open(name + ".tmp", "w") as f:
        if compact:
            json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)
        else:
            json.dump(obj, f, indent=2, ensure_ascii=False)
    os.replace(name + ".tmp", name)

def full_text(p):
    t = (p.get("note_post") or p.get("note_tweet") or {}).get("text") or p.get("text") or ""
    return html.unescape(t)

def refs(p):
    return p.get("referenced_posts") or p.get("referenced_tweets") or []

def parse_time(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))

URL_RE = re.compile(r"https://t\.co/\w+")
# Any link, including ones without a scheme and ones cut off by the 500-character snippet.
LINK_RE = re.compile(r"https?://\S*|(?<![\w.])(?:www\.|pic\.(?:twitter|x)\.com/|t\.co/)\S+|\bhttps?\b", re.I)

def clean_display(text, p):
    """Drop trailing t.co media/quote links; keep other links as their expanded URL."""
    urls = {u.get("url"): u for u in ((p.get("note_post") or p.get("note_tweet") or {}).get("entities") or p.get("entities") or {}).get("urls", [])}
    def rep(m):
        u = urls.get(m.group(0))
        if not u:
            return ""
        ex = u.get("expanded_url") or ""
        if re.match(r"https://(x|twitter)\.com/.+/(status|photo|video)/", ex):
            return ""
        return ex
    out = URL_RE.sub(rep, text)
    return re.sub(r"[ \t]+\n", "\n", out).strip()

def collect():
    """Merge all raw results. Returns posts dict, included posts dict, users, media."""
    posts, inc, users, media, src_of = {}, {}, {}, {}, {}
    sources = load("sources.json", {}).get("sources", [])
    hint = {s["name"]: s.get("category") for s in sources}
    for path in sorted(glob.glob(os.path.join(ROOT, "raw", "*.json"))):
        name = os.path.basename(path)[:-5]
        with open(path) as f:
            r = json.load(f)
        for u in (r.get("includes") or {}).get("users") or []:
            users[u["id"]] = u
        for m in (r.get("includes") or {}).get("media") or []:
            media[m["media_key"]] = m
        for t in (r.get("includes") or {}).get("posts") or (r.get("includes") or {}).get("tweets") or []:
            inc[t["id"]] = t
        for p in r.get("data") or []:
            if p["id"] not in posts:
                posts[p["id"]] = p
                src_of[p["id"]] = set()
            src_of[p["id"]].add(name)
    # extra lookups fetched for quoted/replied posts (authors, media)
    extra = load("raw_extra.json", None)
    if extra:
        for u in (extra.get("includes") or {}).get("users") or []:
            users[u["id"]] = u
        for m in (extra.get("includes") or {}).get("media") or []:
            media[m["media_key"]] = m
        for t in extra.get("data") or []:
            inc[t["id"]] = {**inc.get(t["id"], {}), **t}
    return posts, inc, users, media, src_of, hint

def author_of(p, users):
    u = users.get(p.get("author_id")) or {}
    return u

def media_of(p, media):
    out = []
    for k in (p.get("attachments") or {}).get("media_keys") or []:
        m = media.get(k)
        if not m:
            continue
        url = m.get("url") or m.get("preview_image_url")
        if url:
            item = {"type": m.get("type"), "url": url, "alt": m.get("alt_text") or "", "w": m.get("width"), "h": m.get("height")}
            mp4 = [v for v in m.get("variants") or [] if v.get("content_type") == "video/mp4" and v.get("url")]
            if mp4:
                mp4.sort(key=lambda v: abs((v.get("bit_rate") or 0) - 2_000_000))
                item["video"] = mp4[0]["url"]
            out.append(item)
    return out

def mini(p, users, media):
    if not p:
        return None
    u = author_of(p, users)
    uname = u.get("username") or p.get("username")
    return {
        "id": p["id"],
        "name": u.get("name") or uname or "",
        "handle": uname or "",
        "avatar": (u.get("profile_image_url") or "").replace("_normal.", "_bigger."),
        "verified": bool(u.get("verified")),
        "created_at": p.get("created_at"),
        "text": clean_display(full_text(p), p),
        "media": media_of(p, media),
        "url": f"https://x.com/{uname}/status/{p['id']}" if uname else f"https://x.com/i/status/{p['id']}",
    }

def inc_author_same(p, inc):
    parent = [r for r in refs(p) if r.get("type") == "replied_to"]
    if not parent:
        return False
    pp = inc.get(parent[0]["id"])
    return bool(pp and pp.get("author_id") and pp.get("author_id") == p.get("author_id"))

def engagement(p):
    m = p.get("public_metrics") or {}
    return (m.get("like_count", 0) + 2 * m.get("repost_count", m.get("retweet_count", 0))
            + 1.5 * m.get("quote_count", 0) + m.get("reply_count", 0) + 0.5 * m.get("bookmark_count", 0))

def norm(t):
    t = URL_RE.sub("", t.lower())
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    return " ".join(t.split())[:120]

def has(low, k):
    """Substring match; short keys like 'ai' must be whole words."""
    if len(k.strip()) <= 3:
        return re.search(r"(?<![a-z0-9])" + re.escape(k.strip()) + r"(?![a-z0-9])", low) is not None
    return k in low

def any_has(low, keys):
    return any(has(low, k) for k in keys)

def tokens(t):
    return set(w for w in re.findall(r"[a-z0-9']+", LINK_RE.sub(" ", t).lower()) if len(w) > 3)

def jaccard(a, b):
    if not a or not b:
        return 0
    return len(a & b) / len(a | b)

def score_category(cat, p, text, author, taste, age_h, kind, from_home):
    low = (LINK_RE.sub(" ", text) + " @" + author).lower()
    if not any_has(low, cat["require_any"]):
        return None, []
    if any_has(low, cat.get("exclude_any", [])):
        return None, []
    reasons = []
    fit = 0.0
    hits = []
    for kw, w in cat["keywords"].items():
        if has(low, kw):
            fit += w
            hits.append(kw)
    fit = min(fit, 4.0)
    if kind in cat.get("exclude_kinds", []):
        return None, []
    if cat.get("focus_any") and not any_has(low, cat["focus_any"]):
        return None, []
    eng = engagement(p)
    eng_s = math.log1p(eng)
    rec = math.exp(-age_h / 18.0)
    auth = 1.5 if author.lower() in cat["boost_authors"] else 0.0
    home = 0.6 if from_home else 0.0
    tw = taste.get("authors", {}).get(author.lower(), 0.0)
    words = {w: taste["keywords"][w] for w in tokens(text) if taste.get("keywords", {}).get(w)}
    kw_t = sum(words.values())
    kw_t = max(-2.0, min(2.0, kw_t))
    cat_w = taste.get("categories", {}).get(cat["id"], {}).get("weight", 1.0)
    type_w = taste.get("post_types", {}).get(kind, 0.0)
    s = (1.0 * eng_s + 2.0 * rec + 0.8 * fit + auth + home + tw + kw_t + type_w) * cat_w
    parts = {"engagement": round(eng_s, 2), "recency": round(rec, 2), "fit": round(fit, 2), "known_author": auth,
             "from_home": home, "taste_author": tw, "taste_keywords": round(kw_t, 2), "category_weight": cat_w}
    liked = sorted((w for w in words if words[w] > 0), key=lambda w: (-words[w], w)) if kw_t > 0 else []
    return s, {"hits": hits, "parts": parts, "liked_words": liked}

def rated_text(author, info):
    """Which of the owner's ratings lifted this post, or None."""
    bits = []
    if info["parts"]["taste_author"] > 0:
        bits.append(f"@{author}")
    if info["parts"]["category_weight"] > 1:
        bits.append("this topic")
    if info["liked_words"]:
        bits.append("words like " + " or ".join(f"“{w}”" for w in info["liked_words"][:2]))
    return "your ratings favor " + " and ".join(filter(None, [", ".join(bits[:-1]), bits[-1]])) if bits else None

def why_text(cat, p, author, info, kind, from_home, reposted_by):
    m = p.get("public_metrics") or {}
    bits = []
    if info["parts"]["known_author"]:
        bits.append(f"from @{author}, a go-to account for {cat['title']}")
    elif from_home:
        bits.append(f"from @{author}, who shows up in your home timeline")
    else:
        bits.append(f"from @{author}")
    if info["hits"]:
        bits.append("mentions " + ", ".join(info["hits"][:3]))
    rated = rated_text(author, info)
    if rated:
        bits.append(rated)
    likes = m.get("like_count", 0)
    if likes >= 50:
        bits.append(f"{likes:,} likes")
    if kind == "quote":
        bits.append("quote post")
    elif kind == "reply":
        bits.append("reply with substance")
    if reposted_by and reposted_by.lower() != author.lower():
        bits.append("reposted by @" + reposted_by)
    text = "; ".join(bits)
    return text[:1].upper() + text[1:] + "."

def select(kept, categories, lim, dropped):
    """Fill the feed by score, holding back a few slots for every category that has posts.

    A category gets up to min_per_category posts before higher scores elsewhere can use the
    whole total. Slots it can't use go back to the best remaining posts.
    """
    total = lim["total"]
    reserve = min(lim.get("min_per_category", 2), lim["per_category"], max(1, total // max(1, len(categories))))

    def fill(rows, limit, reserved, picked, thin, count_drops):
        blocked = {i for g in picked.values() for r in g for i in (r["id"], r["qid"]) if i}
        counts = {}
        for g in picked.values():
            for r in g:
                key = (r["cat"]["id"], r["author"].lower())
                counts[key] = counts.get(key, 0) + 1
        for r in rows:
            size = sum(map(len, picked.values()))
            if size >= limit:
                break
            cid = r["cat"]["id"]
            group = picked[cid]
            if r["id"] in {x["id"] for x in group}:
                continue
            if r["fallback"] and cid not in thin:
                if len(group) >= lim["min_fresh_per_category"]:
                    continue
                thin.add(cid)
            if len(group) >= lim["per_category"] or r["score"] < lim["min_score"]:
                continue
            key = (cid, r["author"].lower())
            if counts.get(key, 0) >= lim["max_per_author"]:
                continue
            owed = sum(max(0, n - len(picked[c])) for c, n in reserved.items())
            if len(group) >= reserved.get(cid, 0) and size + owed >= limit:
                continue
            if r["id"] in blocked or r["qid"] in blocked:
                if count_drops:
                    dropped["dup_quote"] = dropped.get("dup_quote", 0) + 1
                continue
            group.append(r)
            blocked.add(r["id"])
            if r["qid"]:
                blocked.add(r["qid"])
            counts[key] = counts.get(key, 0) + 1

    # How much of its reserve each category could use on its own.
    reserved = {}
    for cat in categories:
        alone = {cat["id"]: []}
        fill([r for r in kept if r["cat"]["id"] == cat["id"]], reserve, {}, alone, set(), False)
        reserved[cat["id"]] = len(alone[cat["id"]])
    picked = {cat["id"]: [] for cat in categories}
    thin = set()
    fill(kept, total, reserved, picked, thin, True)
    fill(kept, total, {}, picked, thin, False)
    order = {r["id"]: i for i, r in enumerate(kept)}
    for group in picked.values():
        group.sort(key=lambda r: order[r["id"]])
    return picked

def build(now=None):
    now = now or datetime.now(timezone.utc)
    cats = load("categories.json")
    taste = load("taste.json", {})
    seen = set(load("seen.json", {}).get("served", []))
    posts, inc, users, media, src_of, hint = collect()

    # Resolve reposts to the original post; remember who reposted.
    cands = {}
    reposted_by = {}
    for pid, p in posts.items():
        rt = [r for r in refs(p) if r.get("type") in ("reposted", "retweeted")]
        if rt:
            orig = inc.get(rt[0]["id"])
            if not orig:
                continue
            srcs = src_of[pid]
            pid2 = orig["id"]
            if pid2 not in cands:
                cands[pid2] = (orig, set(srcs), True)
            else:
                cands[pid2][1].update(srcs)
            ru = users.get(p.get("author_id"), {}).get("username")
            if ru:
                reposted_by.setdefault(pid2, ru)
        else:
            if pid in cands:
                cands[pid][1].update(src_of[pid])
            else:
                cands[pid] = (p, set(src_of[pid]), False)

    disliked = set(taste.get("disliked_posts", []))
    rows = []
    low_likes = {c["id"]: 0 for c in cats["categories"]}
    dropped = {"seen": 0, "disliked": 0, "lang": 0, "short": 0, "spam": 0, "lowreply": 0, "dup": 0}
    for pid, (p, srcs, is_rt) in cands.items():
        u = author_of(p, users)
        author = u.get("username") or ""
        if not author:
            continue
        if pid in seen:
            dropped["seen"] += 1; continue
        if pid in disliked:
            dropped["disliked"] += 1; continue
        if p.get("lang") and p.get("lang") not in ("en",):
            dropped["lang"] += 1; continue
        text = full_text(p)
        low = text.lower()
        if any(s in low for s in cats.get("spam_any", [])):
            dropped["spam"] += 1; continue
        rtypes = [r.get("type") for r in refs(p)]
        kind = "quote" if "quoted" in rtypes else ("reply" if "replied_to" in rtypes else "original")
        body = URL_RE.sub("", text).strip()
        if len(body) < (60 if kind == "reply" else 25):
            dropped["short" if kind != "reply" else "lowreply"] += 1; continue
        if kind == "reply" and p.get("conversation_id") and p.get("author_id") and inc_author_same(p, inc):
            kind = "thread"
        if kind == "reply" and engagement(p) < 5 and author.lower() not in sum([c["boost_authors"] for c in cats["categories"]], []):
            dropped["lowreply"] += 1; continue
        likes = (p.get("public_metrics") or {}).get("like_count", 0)
        boosted_any = author.lower() in sum([c["boost_authors"] for c in cats["categories"]], [])
        # A category can set its own min_likes, so small topics aren't held to the global bar.
        floor = {c["id"]: 0 if boosted_any else c.get("min_likes", cats["limits"].get("min_likes", 0)) for c in cats["categories"]}
        if not p.get("created_at"):
            continue
        created = parse_time(p["created_at"])
        age_h = max(0.0, (now - created).total_seconds() / 3600)
        if age_h > cats["limits"].get("fallback_age_hours", 48):
            dropped["old"] = dropped.get("old", 0) + 1; continue
        from_home = any(s.startswith("home") for s in srcs)
        scored = []
        short_of_likes = []
        for cat in cats["categories"]:
            s, info = score_category(cat, p, text, author, taste, age_h, kind, from_home)
            if s is None:
                continue
            if likes < floor[cat["id"]]:
                short_of_likes.append(cat["id"])
                continue
            # small bonus when a saved search for this category found it
            if any(hint.get(sn) == cat["id"] for sn in srcs):
                s += 0.4
            scored.append((s, cat, info))
        if not scored:
            if short_of_likes:
                dropped["lowlikes"] = dropped.get("lowlikes", 0) + 1
                for cid in short_of_likes:
                    low_likes[cid] += 1
            continue
        top = max(x[0] for x in scored)
        # near-ties (within 0.3) go to the more specific category, earlier in categories.json
        near = [x for x in scored if x[0] >= top - 0.3]
        best = near[0]
        best = (top, best[1], best[2])
        qid = next((r.get("id") for r in refs(p) if r.get("type") == "quoted"), None)
        rows.append({"fallback": age_h >= cats["limits"]["max_age_hours"], "qid": qid, "id": pid, "p": p, "author": author, "kind": kind, "score": best[0], "cat": best[1], "info": best[2],
                     "from_home": from_home, "reposted_by": reposted_by.get(pid), "norm": norm(text), "tok": tokens(text)})

    rows.sort(key=lambda r: (r["fallback"], -r["score"], r["id"]))
    # near-duplicate stories: keep the highest scored
    kept = []
    for r in rows:
        if any(r["norm"] == k["norm"] or jaccard(r["tok"], k["tok"]) >= 0.6 for k in kept):
            dropped["dup"] += 1; continue
        kept.append(r)

    lim = cats["limits"]
    picked = select(kept, cats["categories"], lim, dropped)

    feed = []
    for cat in cats["categories"]:
        items = []
        for r in picked[cat["id"]]:
            p = r["p"]
            base = mini(p, users, media)
            quoted = replied = None
            for rf in refs(p):
                if rf.get("type") == "quoted":
                    quoted = mini(inc.get(rf["id"]), users, media) if inc.get(rf["id"]) else {"id": rf["id"], "missing": True}
                if rf.get("type") == "replied_to":
                    replied = mini(inc.get(rf["id"]), users, media) if inc.get(rf["id"]) else {"id": rf["id"], "missing": True}
            m = p.get("public_metrics") or {}
            items.append({
                **base,
                "category": cat["id"],
                "kind": r["kind"],
                "thread": r["kind"] == "thread",
                "reposted_by": r["reposted_by"],
                "quoted": quoted,
                "reply_to": replied,
                "metrics": {"replies": m.get("reply_count", 0), "reposts": m.get("repost_count", m.get("retweet_count", 0)),
                            "likes": m.get("like_count", 0), "views": m.get("impression_count", 0), "bookmarks": m.get("bookmark_count", 0)},
                "score": round(r["score"], 3),
                "why": why_text(r["cat"], p, r["author"], r["info"], r["kind"], r["from_home"], r["reposted_by"]),
            })
        feed.append({"id": cat["id"], "title": cat["title"], "subtitle": cat["subtitle"], "posts": items})

    total = sum(len(c["posts"]) for c in feed)
    out = {"generated_at": now.isoformat(), "categories": feed, "total": total}
    save("feed.json", out, compact=True)
    eligible = {c["id"]: sum(r["cat"]["id"] == c["id"] for r in kept) for c in feed}
    for c in feed:
        if not c["posts"]:
            print(f"{c['id']}: no posts shown. {eligible[c['id']]} matched and {low_likes[c['id']]} more fell short of min_likes.", file=sys.stderr)
    save("candidates.json", {"count": len(kept), "dropped": dropped,
                             "top": [{"id": r["id"], "author": r["author"], "cat": r["cat"]["id"], "score": round(r["score"], 3),
                                      "text": full_text(r["p"])[:140].replace("\n", " ")} for r in kept[:80]]})
    print(json.dumps({"candidates": len(cands), "kept": len(kept), "dropped": dropped,
                      "matched": eligible, "low_likes": low_likes,
                      "per_category": {c["id"]: len(c["posts"]) for c in feed}, "total": total}))

def feedback(path):
    taste = load("taste.json", {})
    with open(path) as f:
        events = json.load(f)
    stop = set("this that with from have they your what about just will into more than them then when were their there would which been also like some only over make made want".split())
    if isinstance(events, dict):
        events = events.get("responses") or events.get("items") or [events]
    applied = set(taste.get("applied", []))
    log = taste["feedback_log"]
    before = len(log)
    for event in events:
        if event.get("type", "feed_feedback") != "feed_feedback":
            continue
        e = event.get("data", event)
        if not e.get("post_id") or e.get("action") not in ("like", "dislike", "sent", "clear"):
            continue
        rid = event.get("id")
        if rid is not None:
            if rid in applied:
                continue
            applied.add(rid)
        log.append(e)

    # Replay only the last vote per post so switching or clearing a vote
    # also undoes capped weights.
    active = {}
    for e in log:
        active.pop(e["post_id"], None)
        if e["action"] != "clear":
            active[e["post_id"]] = e
    taste.update(authors={}, keywords={}, categories={}, liked_posts=[],
                 disliked_posts=[], applied=sorted(applied))
    for e in active.values():
        action = e["action"]
        sign = -1.0 if action == "dislike" else 1.0
        strength = 2.0 if action == "sent" else 1.0
        a = (e.get("author") or "").lstrip("@").lower()
        if a:
            taste["authors"][a] = round(max(-3, min(3, taste["authors"].get(a, 0) + 0.5 * sign * strength)), 3)
        cat = e.get("category")
        if cat:
            c = taste["categories"].setdefault(cat, {"likes": 0, "dislikes": 0})
            c["likes" if sign > 0 else "dislikes"] += int(strength)
            c["weight"] = round(max(0.5, min(1.5, 1.0 + 0.05 * (c["likes"] - c["dislikes"]))), 3)
        for w in tokens(e.get("text") or ""):
            if w in stop:
                continue
            taste["keywords"][w] = round(max(-1, min(1, taste["keywords"].get(w, 0) + 0.1 * sign * strength)), 3)
        key = "disliked_posts" if sign < 0 else "liked_posts"
        if e.get("post_id") and e["post_id"] not in taste[key]:
            taste[key].append(e["post_id"])
    taste["updated_at"] = datetime.now().date().isoformat()
    save("taste.json", taste)
    print(f"applied {len(log) - before} feedback events")


def page_mark(output, tack):
    """Identify a built page and the tack it belongs to."""
    with open(output, "rb") as f:
        return f"{load('tacks.json', {}).get(tack)}:{hashlib.sha256(f.read()).hexdigest()}"

PAGES = {"index.html": "feed", "bookmarks.published.html": "bookmarks"}

def published():
    seen = set(load("seen.json", {}).get("served", []))
    for category in load("feed.json")["categories"]:
        seen.update(post["id"] for post in category["posts"])
    save("seen.json", {"served": sorted(seen)})
    save("published.json", {page: page_mark(page, tack) for page, tack in PAGES.items() if os.path.exists(page)})

def limits(args):
    """Show or change the feed size. Other settings stay as they are."""
    cats = load("categories.json")
    lim = cats["limits"]
    new = {}
    for arg in args:
        key, _, value = arg.partition("=")
        if key not in ("total", "per_category") or not re.fullmatch(r"[0-9]{1,3}", value) or not 1 <= int(value) <= 100:
            raise SystemExit("Use total=N or per_category=N, with N from 1 to 100")
        new[key] = int(value)
    n = max(1, len(cats["categories"]))
    if new:
        lim.update(new)
        if "per_category" not in new and lim["per_category"] * n < lim["total"]:
            lim["per_category"] = math.ceil(lim["total"] / n)
            print(f"Raised per_category to {lim['per_category']} so {n} categories can reach {lim['total']} posts")
        save("categories.json", cats)
    print(f"Up to {min(lim['total'], lim['per_category'] * n)} posts per feed: total={lim['total']} per_category={lim['per_category']}")

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "build"
    if cmd == "build":
        now = None
        if "--now" in sys.argv:
            now = parse_time(sys.argv[sys.argv.index("--now") + 1])
        build(now)
    elif cmd == "published":
        published()
    elif cmd == "limits":
        limits(sys.argv[2:])
    elif cmd == "feedback":
        feedback(sys.argv[2])
    else:
        print(__doc__)
