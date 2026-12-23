# Finite X feed changelog

Newest first. To update a feed, follow [Upgrade](AGENT.md#upgrade).

## 1.1.0

- **Feed size is a setting.** Choose it during setup or later with `feed.py limits`. The default is still 20.
- **New topics show up.** A category can set its own `min_likes`, and each category with suitable posts keeps up to two places when the total is tight. Builds report why a category is empty.
- **Smaller updates.** The page loads `feed.json`, so a refresh sends only that file. Bookmark syncs send only additions and removals.
- **Searches use recent search**, which matches the setup access check. Duplicate account searches are merged.
- **Better learning.** Links no longer count as words in ratings. “Why this was picked” mentions your ratings when they helped, and keeps names capitalized.
- **Easier to find and update.** The setup prompt has the full link, and `template.json` in the data directory records the version and template path.

### Upgrade notes from 1.0.1

- Publish both pages before the first bookmark sync. That sync sends every bookmark once, in several patches if needed, and removes the old list at the end. The new page shows both formats meanwhile.
- Your `sources.json` is kept. Change `search_posts_all` to `search_posts_recent`. If you still have the default searches, merge `ent_accounts3` into `ent_accounts` and `ai_labs` into `ai_accounts` as in `defaults/sources.json`.
- Your `categories.json` is kept and works as is. `min_per_category` defaults to 2 when missing.
- Ratings learned from links disappear the next time `feed.py feedback` runs, even with an empty `[]` list. Every other rating stays.

## 1.0.1

- First public version.
