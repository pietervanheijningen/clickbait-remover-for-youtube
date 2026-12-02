# End-to-end tests

Playwright tests that load the extension into real browsers and check it against the live youtube.com.
Everything runs in Docker; the only requirement is Docker.

```bash
./run.sh                          # all 4 suites, in parallel
./run.sh chrome firefox           # only some suites
./run.sh chrome -g "thumbnails"   # anything else is passed to `playwright test`
./run.sh report                   # merged HTML report on http://localhost:9323
```

| Suite | Browser | Emulates |
|---|---|---|
| `chrome` | Chromium | desktop, www.youtube.com |
| `firefox` | Firefox | desktop, www.youtube.com |
| `chrome-mobile` | Chromium | Pixel 7 (Android Chrome), m.youtube.com |
| `firefox-mobile` | Firefox | Firefox for Android UA + touch + phone viewport, m.youtube.com |

Each suite runs in its own container, and each container runs `WORKERS` browsers (default 3) in parallel.
Every test gets a fresh browser profile with the extension freshly installed, so settings never leak between tests.

Env vars: `WORKERS`, `RETRIES` (default 1, since YouTube is a live site), `LOGIN_EVERYWHERE=1`, `FIREFOX_MANIFEST`
(default `firefox_manifest.json`; set to `manifest.json` to try the Chrome MV3 manifest in Firefox).

## What is tested

- **`specs/thumbnails.spec.ts`**: for every page in `lib/pages.ts` (search, live search, watch page, mix playlist,
  channel videos/home/shorts/streams/playlists, plus home/subscriptions/history/You when logged in):
  thumbnails are replaced on page load and after scrolling (lazy loading), and none render as broken (grey) tiles.
  Also the end screen ("up next" card and stills grid) when a video ends.
- **`specs/titles.spec.ts`**: titles are re-cased on those pages, and every title format renders correctly.
- **`specs/settings.spec.ts`**: defaults after install, the popup, and changing a setting updates an open page
  (thumbnails and titles) without a reload.

The extension is the repo root, mounted read-only. Tests copy the same files `createZips.sh` ships, using
`firefox_manifest.json` as the manifest for Firefox.

## How the checks work

- **Thumbnails**: the extension redirects image requests (`declarativeNetRequest`), which doesn't change `img.src`.
  So `lib/thumbnails.ts` follows every `i*.ytimg.com/vi*/…` request through its redirects and classifies the file
  that finally loaded: `hqN` / `oarN` (Shorts) / `maxresN` = replaced, other auto-frames = neutral, live streams and
  `cbr_original` fallbacks (frame doesn't exist) = allowed originals, anything else = original (failure). In Firefox the
  redirect isn't visible, so only the final file is checked.
  Failures are grouped by URL pattern, e.g. `NOT REPLACED: i.ytimg.com/vi/<id>/oar2.jpg` or
  `REPLACEMENT BROKEN (HTTP 404): …/hq720.jpg -> …/hq1.jpg`. Each test attaches `thumbnails.json` with every load.
- **Titles**: `lib/titles.ts` has the test's own list of YouTube title selectors (independent from the extension's CSS),
  and compares what the browser renders (`innerText`, which applies `text-transform`) against each format's rules.
  It polls until all titles match (the CSS can land after the page renders). The rules accept the extension's known
  CSS-only limits (see the comments in `lib/titles.ts`). Each test attaches `titles.json`.
- New YouTube page types: add them to `lib/pages.ts`. New title markup: add the selector to `TITLE_SELECTORS`.

## Firefox notes

- Playwright's Firefox can't load extensions itself. `lib/firefox-rdp.ts` starts Firefox with its remote debugging
  server and installs the extension as a temporary add-on (like `about:debugging`).
- Playwright's Firefox can't open `moz-extension://` pages, so on Firefox settings are written to `storage.sync` from the
  extension's background context (exactly what the popup does), and the popup UI test is skipped.
- "Firefox mobile" is desktop Firefox with an Android user agent, touch and a phone viewport. Real Firefox for Android
  isn't available in Docker.

## Login

See [auth/README.md](auth/README.md). Without `auth/cookies.txt`, login-only pages are skipped.

## Results

`results/` (gitignored): `<suite>.log`, merged HTML report in `results/report/`, and per-test artifacts
(screenshot + Playwright trace on failure, `thumbnails.json` / `titles.json`).
