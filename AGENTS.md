# AGENTS.md

Browser extension (Chrome + Firefox) that de-clickbaits YouTube: swaps video thumbnails for auto-generated frames and re-cases video titles. Plain JS, no build step, no runtime dependencies. End-to-end tests live in `tests/` (Playwright, run in Docker).

## Layout

| Path | Role |
|---|---|
| `manifest.json` | Chrome, Manifest V3. Source of truth for the version. |
| `firefox_manifest.json` | Firefox, Manifest V3 (`background.scripts`, Firefox 128+). Swapped in as `manifest.json` only when zipping. |
| `js/background.js` | Service worker. Owns the thumbnail redirect rule and relays settings changes to tabs. |
| `js/youtube.js` | Content script on `www.`/`m.youtube.com`. Injects title CSS; rewrites thumbnails already on the page. |
| `js/options_popup.js` + `options_popup.html` | Toolbar popup: two radio groups, i18n, donate screen. |
| `_locales/<lang>/messages.json` | i18n strings (`en` is default). Every locale must keep the same keys. |
| `createZips.sh` | Builds `chrome.zip` and `firefox.zip` (gitignored). |
| `changelog.md` | Newest version on top. |
| `tests/` | Playwright E2E suites against live YouTube (see `tests/README.md`). Not shipped. |

## How it works

**Settings** live in `chrome.storage.sync`:
- `preferred_thumbnail_file`: `hq1` (start), `hq2` (middle), `hq3` (end), `hqdefault` (= do not modify). Default `hq1`.
- `video_title_format`: `lowercase`, `capitalize_first_letter`, `capitalise_words`, `default` (= do not modify). Default `capitalize_first_letter`.

These values are persisted in users' synced storage. Don't rename them, even to fix the z/s spelling mismatch.

**Data flow:** the popup writes to storage. `background.js` listens to `storage.onChanged`, updates the redirect rule, and forwards the `changes` object to every YouTube tab via `tabs.sendMessage`. `youtube.js` handles each key it recognises.

**Thumbnails** are swapped in three ways:
1. *Network level (main mechanism):* `declarativeNetRequest` dynamic rules built by `thumbnailRedirectRules()` in `background.js` redirect `i.ytimg.com` / `i1.ytimg.com` / `i9.ytimg.com` `.../(vi|vi_webp)/<id>/<cover>(_custom_N)?.(jpg|webp)` to an auto-generated frame of the chosen position N (1/2/3), keeping the extension:
   - rule 1: landscape covers (`default|hqdefault|mqdefault|sddefault|hq720`) → `hqN`
   - rule 2: Shorts covers (`oardefault|sardefault`, and the other `oarN` frames: YouTube often uses `oar2`, sometimes `oar3`, as the Shorts cover) → `oarN` (portrait)
   - rule 3: `maxresdefault` (watch page poster, end-screen cards) → `maxresN`
   - rule 4 (allow, higher priority): live streams (URLs with `v=`; no frames exist while live) and `cbr_original` fallback URLs are left alone.
   Choosing `hqdefault` ("do not modify") removes all rules. The signed `sqp`/`rs` query is carried over; the server ignores it.
2. *Fallback:* when a frame doesn't exist (premieres, brand-new uploads), i.ytimg.com returns a 120x90 grey placeholder. `youtube.js` detects that on image `load`/`error` and reloads the original cover with `cbr_original` added, which rule 4 lets through.
3. *DOM level (live switching only):* `updateThumbnails()` rewrites `src` on `<img>` elements and inline `background-image` styles that are already loaded, using the same name mapping (`replacementName()`), and appends `stringtokillcache` to bypass the cache. Rewritten `<img>`s keep YouTube's original URL in `data-cbr-original-src`, and "do not modify" restores exactly that: the cover can't be derived from a frame name (a Shorts cover may be `oardefault` or `oar2`, and often only one exists).

**Titles** are pure CSS, on purpose (keep it that way): one `<style>` element (`window.styleElement`) built by `titleRule()` from the `TITLE_SELECTORS` list in `youtube.js`, using `text-transform: lowercase` plus `::first-letter` (capitalise sentence) or `::first-line` (capitalise words). Those pseudo-elements need `display: block`. If YouTube changes its markup, `TITLE_SELECTORS` is what breaks. Don't list both an element and one nested in it: nested `::first-line` rules break each other. Known CSS limits, accepted and mirrored in the tests (`tests/lib/titles.ts`):
- A leading emoji is taken as the "first letter", so the next letter stays lowercase.
- Capitalise words only applies to the first rendered line. Firefox doesn't combine `::first-line` capitalize with lowercase, so the first line keeps the original casing apart from the first letters.

**Re-injection:** when the background script starts (install, update, or browser start) it calls `scripting.executeScript` on open `www.youtube.com` and `m.youtube.com` tabs (`YOUTUBE_TABS`). `youtube.js` uses `typeof window.styleElement === 'undefined'` as its "already injected" guard.

## Gotchas

- When adding a thumbnail name, keep `background.js` (`thumbnailRedirectRules`) and `youtube.js` (`THUMBNAIL`, `replacementName`) in sync. Check which files exist first (`curl -I https://i.ytimg.com/vi/<id>/<name>.jpg`): frames don't exist for every video.
- Adding a rule needs no new permission (DNR rules are covered by `declarativeNetRequestWithHostAccess`).
- Both manifests are MV3 and share all JS. Firefox differs in `background.scripts` (no service worker) and `browser_specific_settings`. Keep their `permissions` / `host_permissions` in sync.
- `firefox_manifest.json` declares `data_collection_permissions: {required: ["none"]}` for AMO. If the extension ever sends data anywhere, that declaration must change.
- The two manifests have separate `version` fields that move together: bump both when releasing.
- Don't add top-level files or folders starting with `_` (other than `_locales`): Chrome then refuses to "Load unpacked" the repo root.
- Code style: 4-space indent, `function` callbacks, `chrome.*` callback APIs (no promises/async), no modules.

## Rules for agents

- **Don't** `git commit`, `git push`, or upload to the Chrome Web Store / AMO. The maintainer does these. Leave changes in the working tree.
- Everything else (code, locales, changelog, version bumps, the donate screen) is fine to edit when the task calls for it.
- **Avoid adding permissions or host permissions** to `manifest.json` (or `firefox_manifest.json`). New permissions make the browser show users a scary "new permissions" prompt on update and disable the extension until they accept. Find a solution within the existing permissions; if one is truly unavoidable, flag it to the maintainer before making the change.
- Verify changes with the E2E tests: `tests/run.sh` (all suites) or e.g. `tests/run.sh chrome -g titles`. Many tests currently fail because of known extension bugs. Compare against a run on the unchanged code rather than expecting all green.
- When YouTube adds a new page type, thumbnail URL or title markup, add it to `tests/lib/pages.ts` / `tests/lib/titles.ts` so it stays covered.

## Common tasks

- **Run locally:** Chrome → `chrome://extensions` → Developer mode → "Load unpacked" → repo root. Firefox → `about:debugging` → Load Temporary Add-on (temporarily copy `firefox_manifest.json` over `manifest.json`, then restore it).
- **Package:** `./createZips.sh` (needs `zip`). It temporarily renames the manifests, so don't run it with uncommitted manifest edits you can't recover.
- **Add a translation:** copy `_locales/en/messages.json` to `_locales/<code>/` and translate the `message` values only. Popup text uses `data-localize="__MSG_key__"`; the English text in the HTML is a fallback.
- **Add a setting:** add the radio inputs (`name` = storage key) to `options_popup.html`, add the key to `optionKeys` in `options_popup.js`, add a default in `background.js` `onInstalled`, add a `case` in `youtube.js`'s message handler, and add locale strings to **every** locale.
- **Release:** bump `version` in both manifests, add a `changelog.md` entry, then run `createZips.sh`. The maintainer uploads to the stores.
