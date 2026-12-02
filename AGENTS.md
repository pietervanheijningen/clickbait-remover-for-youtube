# AGENTS.md

Browser extension (Chrome + Firefox) that de-clickbaits YouTube: swaps video thumbnails for auto-generated frames and re-cases video titles. Plain JS, no build step, no runtime dependencies. End-to-end tests live in `_tests/` (Playwright, run in Docker).

## Layout

| Path | Role |
|---|---|
| `manifest.json` | Chrome, Manifest V3. Source of truth for the version. |
| `firefox_manifest.json` | Firefox, Manifest V2. Swapped in as `manifest.json` only when zipping. |
| `js/background.js` | Service worker. Owns the thumbnail redirect rule and relays settings changes to tabs. |
| `js/youtube.js` | Content script on `www.`/`m.youtube.com`. Injects title CSS; rewrites thumbnails already on the page. |
| `js/options_popup.js` + `options_popup.html` | Toolbar popup: two radio groups, i18n, donate screen. |
| `_locales/<lang>/messages.json` | i18n strings (`en` is default). Every locale must keep the same keys. |
| `createZips.sh` | Builds `chrome.zip` and `firefox.zip` (gitignored). |
| `changelog.md` | Newest version on top. |
| `_tests/` | Playwright E2E suites against live YouTube (see `_tests/README.md`). Not shipped. |

## How it works

**Settings** live in `chrome.storage.sync`:
- `preferred_thumbnail_file`: `hq1` (start), `hq2` (middle), `hq3` (end), `hqdefault` (= do not modify). Default `hq1`.
- `video_title_format`: `lowercase`, `capitalize_first_letter`, `capitalise_words`, `default` (= do not modify). Default `capitalize_first_letter`.

These values are persisted in users' synced storage. Don't rename them, even to fix the z/s spelling mismatch.

**Data flow:** the popup writes to storage. `background.js` listens to `storage.onChanged`, updates the redirect rule, and forwards the `changes` object to every YouTube tab via `tabs.sendMessage`. `youtube.js` handles each key it recognises.

**Thumbnails** are swapped in two ways:
1. *Network level (main mechanism):* a `declarativeNetRequest` dynamic rule (id `1`) redirects `i.ytimg.com` / `i9.ytimg.com` `.../(vi|vi_webp)/<id>/(default|hqdefault|mqdefault|sddefault|hq720)(_custom_N)?.jpg` to `https://i.ytimg.com/<vi>/<id>/<hqN>.jpg`. Choosing `hqdefault` removes the rule.
2. *DOM level (live switching only):* `updateThumbnails()` rewrites `src` on `<img>` elements and inline `background-image` styles that are already loaded, appending `?stringtokillcache` to bypass the cache.

**Titles** are pure CSS: one `<style>` element (`window.styleElement`) using `text-transform` and `::first-letter` / `::first-line` on YouTube selectors (`#video-title`, `.ytp-videowall-still-info-title`, and mobile `m.youtube.com` selectors). If YouTube changes its markup, the selector lists are what break.

**Re-injection:** when the background script starts (install, update, or browser start) it calls `scripting.executeScript` on open `www.youtube.com` tabs. `youtube.js` uses `typeof window.styleElement === 'undefined'` as its "already injected" guard.

## Gotchas

- When editing the thumbnail regex, keep it in sync in three places: the DNR `regexFilter` in `background.js`, and both the `<img>` and background-image matchers in `youtube.js`. Note that the DNR rule matches the *source* names (`default|hqdefault|mqdefault|sddefault|hq720`) and `youtube.js` matches *already rewritten* names (`hq1|hq2|hq3|hqdefault|mqdefault|hq720`).
- **The Firefox build is currently broken** (a fix is planned). `firefox_manifest.json` is MV2 (`webRequest`, `browser_action`, persistent background), but the shared `background.js` uses MV3-only APIs (`declarativeNetRequest`, `scripting`). For now, target Chrome and don't spend effort keeping Firefox working unless asked.
- The two manifests have separate `version` fields. They are meant to move together, but Firefox has been left behind on purpose for now (Chrome `0.9.1`, Firefox `0.9`). When releasing, bump only `manifest.json` until Firefox is fixed.
- **Known bug (to fix):** re-injection on startup in `background.js` only queries `www.youtube.com` tabs, so open `m.youtube.com` tabs get neither the content script nor the settings broadcast. The `storage.onChanged` relay has the same `www`-only query. Leave it alone unless the task is to fix it.
- Code style: 4-space indent, `function` callbacks, `chrome.*` callback APIs (no promises/async), no modules.

## Rules for agents

- **Don't** `git commit`, `git push`, or upload to the Chrome Web Store / AMO. The maintainer does these. Leave changes in the working tree.
- Everything else (code, locales, changelog, version bumps, the donate screen) is fine to edit when the task calls for it.
- **Avoid adding permissions or host permissions** to `manifest.json` (or `firefox_manifest.json`). New permissions make the browser show users a scary "new permissions" prompt on update and disable the extension until they accept. Find a solution within the existing permissions; if one is truly unavoidable, flag it to the maintainer before making the change.
- Verify changes with the E2E tests: `_tests/run.sh` (all suites) or e.g. `_tests/run.sh chrome -g titles`. Many tests currently fail because of known extension bugs. Compare against a run on the unchanged code rather than expecting all green.
- When YouTube adds a new page type, thumbnail URL or title markup, add it to `_tests/lib/pages.ts` / `_tests/lib/titles.ts` so it stays covered.

## Common tasks

- **Run locally:** Chrome → `chrome://extensions` → Developer mode → "Load unpacked" → repo root. Firefox → `about:debugging` → Load Temporary Add-on (temporarily copy `firefox_manifest.json` over `manifest.json`, then restore it).
- **Package:** `./createZips.sh` (needs `zip`). It temporarily renames the manifests, so don't run it with uncommitted manifest edits you can't recover.
- **Add a translation:** copy `_locales/en/messages.json` to `_locales/<code>/` and translate the `message` values only. Popup text uses `data-localize="__MSG_key__"`; the English text in the HTML is a fallback.
- **Add a setting:** add the radio inputs (`name` = storage key) to `options_popup.html`, add the key to `optionKeys` in `options_popup.js`, add a default in `background.js` `onInstalled`, add a `case` in `youtube.js`'s message handler, and add locale strings to **every** locale.
- **Release:** bump `version` in `manifest.json`, add a `changelog.md` entry, then run `createZips.sh`. The maintainer uploads to the stores.
