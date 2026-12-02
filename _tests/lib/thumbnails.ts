// Tracks which thumbnail images the browser actually downloaded.
//
// The extension swaps thumbnails with a network-level redirect, which does NOT
// change `img.src`. So we look at the network: every thumbnail request is
// followed through its redirect chain, and the file that finally loaded is
// classified.
import { expect, type Page, type Request, type TestInfo } from '@playwright/test';

export const THUMBNAIL_URL = /^https:\/\/i\d*\.ytimg\.com\/(vi|vi_webp)\/([^/]+)\/([^/?#]+)/;

/** Auto-generated frames the extension redirects to. */
const REPLACED = /^hq[123]\.(jpg|webp)$/;
/** Other auto-generated frames: not clickbait, so neither pass nor fail. */
const NEUTRAL_FRAMES = [
    /^(mq|sd|maxres)?[123]\.(jpg|webp)$/, // other sizes of the auto frames
    /^[a-z0-9]*default_\d+\.(jpg|webp)$/, // chapter frames, e.g. hqdefault_123000.jpg
];

export type ThumbnailKind = 'replaced' | 'neutral' | 'original';

export type ThumbnailLoad = {
    requestedUrl: string;
    finalUrl: string;
    videoId: string;
    file: string;
    kind: ThumbnailKind;
    status: number | null;
    failure: string | null;
};

export function classify(url: string) {
    const m = url.match(THUMBNAIL_URL);
    if (!m) return null;
    const [, , videoId, file] = m;
    let kind: ThumbnailKind = 'original';
    if (REPLACED.test(file)) kind = 'replaced';
    else if (NEUTRAL_FRAMES.some(re => re.test(file))) kind = 'neutral';
    return { videoId, file, kind };
}

/** Groups file names into patterns, e.g. hq720_custom_3.jpg -> hq720_custom_N.jpg. */
function pattern(url: string) {
    const m = url.match(THUMBNAIL_URL);
    if (!m) return url;
    const host = new URL(url).host;
    return `${host}/${m[1]}/<id>/${m[3].replace(/_custom_\d+/, '_custom_N').replace(/_\d{3,}/, '_N')}`;
}

export class ThumbnailTracker {
    private requests: Request[] = [];

    constructor(page: Page) {
        page.on('request', r => {
            // Only chain starts; redirect targets are reached via redirectedTo().
            if (r.redirectedFrom() === null && THUMBNAIL_URL.test(r.url())) this.requests.push(r);
        });
    }

    /** Use with `loads(since)` to only look at thumbnails loaded after this point. */
    mark(): number {
        return this.requests.length;
    }

    count(since = 0): number {
        return this.requests.length - since;
    }

    async loads(since = 0): Promise<ThumbnailLoad[]> {
        return Promise.all(this.requests.slice(since).map(async first => {
            let last = first;
            while (last.redirectedTo()) last = last.redirectedTo()!;
            const response = await Promise.race([
                last.response(),
                new Promise<null>(r => setTimeout(() => r(null), 10_000)),
            ]).catch(() => null);
            const info = classify(last.url());
            return {
                requestedUrl: first.url(),
                finalUrl: last.url(),
                videoId: info?.videoId ?? '?',
                file: info?.file ?? last.url(),
                // A redirect to something that isn't a ytimg thumbnail counts as replaced-by-something-else.
                kind: info?.kind ?? 'original',
                status: response?.status() ?? null,
                failure: last.failure()?.errorText ?? null,
            };
        }));
    }
}

/** Waits until at least `min` thumbnails were requested, then until no new ones arrive for a moment. */
export async function waitForThumbnails(page: Page, tracker: ThumbnailTracker, { since = 0, min = 1, timeout = 30_000 } = {}) {
    await expect.poll(() => tracker.count(since), {
        message: `expected at least ${min} thumbnail image request(s) — did the page load any videos?`,
        timeout,
    }).toBeGreaterThanOrEqual(min);
    let last = -1;
    for (let i = 0; i < 20 && tracker.count(since) !== last; i++) {
        last = tracker.count(since);
        await page.waitForTimeout(1500);
    }
}

export type ThumbnailExpectation = {
    /** The file the extension should have loaded, e.g. 'hq2'. */
    expected: 'hq1' | 'hq2' | 'hq3';
    /** Video ids to ignore, e.g. the video currently playing on a watch page (its player poster). */
    ignoreVideoIds?: string[];
};

/** Fails with a readable, grouped report of every thumbnail that wasn't replaced correctly. */
export async function expectThumbnailsReplaced(loads: ThumbnailLoad[], { expected, ignoreVideoIds = [] }: ThumbnailExpectation, testInfo: TestInfo) {
    const relevant = loads.filter(l => !ignoreVideoIds.includes(l.videoId));
    const problems = new Map<string, string[]>();
    const add = (key: string, url: string) => problems.set(key, [...(problems.get(key) ?? []), url]);

    for (const l of relevant) {
        if (l.kind === 'neutral') continue;
        if (l.kind === 'original') {
            add(`NOT REPLACED (original thumbnail shown): ${pattern(l.finalUrl)}`, l.finalUrl);
        } else if (!l.file.startsWith(`${expected}.`)) {
            add(`WRONG FRAME (expected ${expected}): ${pattern(l.finalUrl)}`, l.finalUrl);
        } else if (l.failure || (l.status !== null && l.status >= 400)) {
            add(`REPLACEMENT BROKEN (${l.failure ?? `HTTP ${l.status}`}, shows as grey tile): ${pattern(l.requestedUrl)} -> ${pattern(l.finalUrl)}`, l.requestedUrl);
        }
    }

    const ok = relevant.filter(l => l.kind === 'replaced' && l.file.startsWith(`${expected}.`) && !l.failure && (l.status ?? 200) < 400).length;
    const summary = `${ok}/${relevant.length} thumbnails correctly replaced with ${expected}`;
    await testInfo.attach('thumbnails.json', { body: JSON.stringify(relevant, null, 2), contentType: 'application/json' });

    const report = [...problems].map(([key, urls]) => `  ${urls.length}x ${key}\n      e.g. ${urls[0]}`).join('\n');
    expect(problems.size, `${summary}. Problems:\n${report}`).toBe(0);
}

/** Thumbnails visible on screen whose image failed to load (rendered as empty/grey boxes). */
export async function expectNoBrokenThumbnails(page: Page) {
    const broken = await page.evaluate((source) => {
        const re = new RegExp(source);
        return [...document.querySelectorAll('img')]
            .filter(img => re.test(img.currentSrc || img.src))
            .filter(img => { const r = img.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
            .filter(img => img.complete && img.naturalWidth === 0)
            .map(img => img.currentSrc || img.src);
    }, THUMBNAIL_URL.source);
    expect(broken, `${broken.length} visible thumbnail(s) failed to load:\n  ${broken.slice(0, 10).join('\n  ')}`).toEqual([]);
}
