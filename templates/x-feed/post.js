  var ICON = {
    reply: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H9l-5 4v-14.5z"/></svg>',
    repost: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10l-2.5-2.5M17 17H7l2.5 2.5M17 7v4M7 17v-4"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.9c0 5.4-7.5 10-7.5 10z"/></svg>',
    views: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 20V10M10 20V4M15 20v-7M20 20V8"/></svg>',
    thumbUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M7 10.5L11 3c1.4 0 2.5 1.1 2.5 2.5V9H19a2 2 0 0 1 2 2.3l-1.1 6.5A2.5 2.5 0 0 1 17.4 20H7m0-9.5V20H4.5a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1H7z"/></svg>',
    thumbDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M17 13.5L13 21c-1.4 0-2.5-1.1-2.5-2.5V15H5a2 2 0 0 1-2-2.3l1.1-6.5A2.5 2.5 0 0 1 6.6 4H17m0 9.5V4h2.5a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H17z"/></svg>',
    ext: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6.5 3.5h11a1 1 0 0 1 1 1V21l-6.5-4.2L5.5 21V4.5a1 1 0 0 1 1-1z"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>'
  };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function linkify(s) {
    var out = esc(s);
    out = out.replace(/(https?:\/\/[^\s<]+)/g, function (u) { var label = u.replace(/^https?:\/\//, "").replace(/\/$/, ""); if (label.length > 32) label = label.slice(0, 30) + "…"; return '<a href="' + u + '" target="_blank" rel="noopener">' + label + "</a>"; });
    out = out.replace(/(^|[\s(])@([A-Za-z0-9_]{1,15})/g, '$1<a href="https://x.com/$2" target="_blank" rel="noopener">@$2</a>');
    out = out.replace(/(^|\s)#(\w+)/g, '$1<a href="https://x.com/hashtag/$2" target="_blank" rel="noopener">#$2</a>');
    return out;
  }
  function fmt(n) { n = n || 0; if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M"; if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K"; return String(n); }
  function ago(iso) {
    if (!iso) return "";
    var d = (Date.now() - new Date(iso).getTime()) / 1000;
    if (d < 60) return "now";
    if (d < 3600) return Math.floor(d / 60) + "m";
    if (d < 86400) return Math.floor(d / 3600) + "h";
    if (d < 7 * 86400) return Math.floor(d / 86400) + "d";
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  function fullDate(iso) { try { return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch (e) { return ""; } }

  function mediaHTML(media, postUrl) {
    if (!media || !media.length) return "";
    var n = Math.min(media.length, 4);
    var cells = media.slice(0, 4).map(function (m) {
      if (m.video) {
        return '<div class="m"><video controls playsinline preload="none" poster="' + esc(m.url) + '" src="' + esc(m.video) + '"></video></div>';
      }
      var img = '<img loading="lazy" src="' + esc(m.url) + '" alt="' + esc(m.alt || "") + '">';
      if (m.type === "video" || m.type === "animated_gif") {
        return '<a class="m" href="' + esc(postUrl) + '" target="_blank" rel="noopener">' + img + '<span class="play"><span><svg width="22" height="22" viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg></span></span><span class="vtag">' + (m.type === "animated_gif" ? "GIF" : "Video") + "</span></a>";
      }
      return '<a class="m" href="' + esc(postUrl) + '" target="_blank" rel="noopener">' + img + "</a>";
    }).join("");
    return '<div class="media n' + n + '">' + cells + "</div>";
  }

  function miniHead(p, small) {
    return '<div class="' + (small ? "qhead" : "head") + '">' +
      (small ? '<img class="avatar sm" src="' + esc(p.avatar) + '" alt="" loading="lazy">' : "") +
      '<span class="name">' + esc(p.name) + '</span><span class="handle">@' + esc(p.handle) + '</span><span class="dot">·</span><span class="time" title="' + esc(fullDate(p.created_at)) + '">' + esc(ago(p.created_at)) + "</span></div>";
  }

  function quoteHTML(q) {
    if (!q) return "";
    if (q.missing) return '<a class="quote" href="https://x.com/i/status/' + esc(q.id) + '" target="_blank" rel="noopener"><span class="handle">Quoted post on X</span></a>';
    return '<a class="quote" href="' + esc(q.url) + '" target="_blank" rel="noopener">' + miniHead(q, true) + '<div class="text">' + linkify(q.text) + "</div>" + mediaHTML(q.media, q.url) + "</a>";
  }

  function parentHTML(r) {
    if (!r) return "";
    if (r.missing) return "";
    return '<div class="parent"><a href="' + esc(r.url) + '" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">' + miniHead(r, false) + '</a><div class="text">' + linkify(r.text) + "</div>" + mediaHTML(r.media, r.url) + "</div>";
  }

  function postHTML(p, saved) {
    var long = (p.text || "").length > 600;
    var repost = p.reposted_by && p.reposted_by.toLowerCase() !== p.handle.toLowerCase() ? '<div class="repost">' + ICON.repost + " @" + esc(p.reposted_by) + " reposted</div>" : "";
    var replyLine = p.reply_to && !p.reply_to.missing && p.kind !== "thread" ? '<div class="replying">Replying to <a href="https://x.com/' + esc(p.reply_to.handle) + '" target="_blank" rel="noopener">@' + esc(p.reply_to.handle) + "</a></div>" : "";
    var badge = p.kind === "thread" ? '<span class="badge">Thread</span>' : "";
    var m = p.metrics || {};
    return '<article class="post" data-id="' + esc(p.id) + '">' + repost +
      '<a href="https://x.com/' + esc(p.handle) + '" target="_blank" rel="noopener"><img class="avatar" src="' + esc(p.avatar) + '" alt="" loading="lazy"></a>' +
      '<div class="body">' +
        '<div class="head"><a class="name" href="https://x.com/' + esc(p.handle) + '" target="_blank" rel="noopener">' + esc(p.name) + '</a><span class="handle">@' + esc(p.handle) + '</span><span class="dot">·</span><span class="time" title="' + esc(fullDate(p.created_at)) + '">' + esc(ago(p.created_at)) + "</span>" + badge +
          '<span class="spacer"></span><a class="open" href="' + esc(p.url) + '" target="_blank" rel="noopener" aria-label="Open on X" title="Open on X">' + ICON.ext + "</a></div>" +
        replyLine +
        (p.kind === "reply" || p.kind === "thread" ? parentHTML(p.reply_to) : "") +
        '<div class="text' + (long ? " clamp" : "") + '">' + linkify(p.text) + "</div>" +
        (long ? '<button class="more" type="button">Show more</button>' : "") +
        mediaHTML(p.media, p.url) +
        quoteHTML(p.quoted) +
        '<div class="metrics"><span>' + ICON.reply + fmt(m.replies) + "</span><span>" + ICON.repost + fmt(m.reposts) + "</span><span>" + ICON.heart + fmt(m.likes) + "</span><span>" + ICON.views + fmt(m.views) + "</span></div>" +
        actionsHTML(p, saved) +
        '<div class="why">' + esc(p.why || "") + "</div>" +
      "</div></article>";
  }
