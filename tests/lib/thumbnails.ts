// Tracks which thumbnail images the browser actually downloaded.
//
// The extension swaps thumbnails with a network-level redirect, which does NOT
// change `img.src`. So we look at the network: every thumbnail request is
// followed through its redirect chain, and the file that finally loaded is
// classified.
import { expect, type Page, type Request, type TestInfo } from '@playwright/test';

export const THUMBNAIL_URL = /^https:\/\/i\d*\.ytimg\.com\/(vi|vi_webp)\/([^/]+)\/([^/?#]+)/;

/** Auto-generated frames the extension redirects to: hqN (landscape), oarN (Shorts), maxresN (large). */
const FRAME = /^(hq|oar|maxres)([123])\.(jpg|webp)$/;
/** Other auto-generated frames: not clickbait, so neither pass nor fail. */
const NEUTRAL_FRAMES = [
    /^(mq|sd)?[123]\.(jpg|webp)$/, // other sizes of the auto frames
    /^hq720_[123]\.(jpg|webp)$/, // 16:9 auto frames, sometimes shown by YouTube itself
    /^[a-z0-9]*default_\d+\.(jpg|webp)$/, // chapter frames, e.g. hqdefault_123000.jpg
];
/** Live streams have no auto frames; their thumbnail URLs carry a `v=` parameter and are left alone. */
const LIVE = /[?&]v=/;
/** Added by the extension when it falls back to the original thumbnail because a frame doesn't exist. */
export const FALLBACK_MARKER = 'cbr_original';

/**
 * replaced: an auto frame (hqN/oarN/maxresN); neutral: other frames; original: a cover (clickbait);
 * live: a live stream (no frames exist); fallback: original reloaded after a frame failed to load.
 */
export type ThumbnailKind = 'replaced' | 'neutral' | 'original' | 'live' | 'fallback';

export type ThumbnailLoad = {
    requestedUrl: string;
    finalUrl: string;
    videoId: string;
    file: string;
    /** For replaced: '1', '2' or '3'. */
    frame: string | null;
    kind: ThumbnailKind;
    /** Redirected by the extension, or rewritten by it on the page (vs. requested by YouTube itself). */
    redirected: boolean;
    status: number | null;
    failure: string | null;
};

export function classify(url: string) {
    const m = url.match(THUMBNAIL_URL);
    if (!m) return null;
    const [, , videoId, file] = m;
    const frame = file.match(FRAME)?.[2] ?? null;
    let kind: ThumbnailKind = 'original';
    if (url.includes(FALLBACK_MARKER)) kind = 'fallback';
    else if (LIVE.test(url)) kind = 'live';
    else if (frame) kind = 'replaced';
    else if (NEUTRAL_FRAMES.some(re => re.test(file))) kind = 'neutral';
    return { videoId, file, frame, kind };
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

    /**
     * @param redirectsVisible false for Firefox: Playwright only sees the final URL of a
     *   redirect there, so every frame is assumed to have been chosen by the extension.
     */
    constructor(page: Page, private redirectsVisible = true) {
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
            const requested = classify(first.url());
            return {
                requestedUrl: first.url(),
                finalUrl: last.url(),
                videoId: info?.videoId ?? '?',
                file: info?.file ?? last.url(),
                frame: info?.frame ?? null,
                // Live/fallback is decided by the URL YouTube (or the extension's fallback) asked for.
                kind: requested?.kind === 'live' || requested?.kind === 'fallback' ? requested.kind : info?.kind ?? 'original',
                redirected: !this.redirectsVisible || first !== last || first.url().includes('stringtokillcache'),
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

const isBroken = (l: ThumbnailLoad) => !!l.failure || (l.status !== null && l.status >= 400);

/** Fails with a readable, grouped report of every thumbnail that wasn't replaced correctly. */
export async function expectThumbnailsReplaced(loads: ThumbnailLoad[], { expected, ignoreVideoIds = [] }: ThumbnailExpectation, testInfo: TestInfo) {
    const relevant = loads.filter(l => !ignoreVideoIds.includes(l.videoId));
    const frame = expected.slice(2);
    // Videos whose missing frame was recovered by falling back to the original thumbnail.
    const recovered = new Set(relevant.filter(l => l.kind === 'fallback' && !isBroken(l)).map(l => l.videoId));
    const problems = new Map<string, string[]>();
    const add = (key: string, url: string) => problems.set(key, [...(problems.get(key) ?? []), url]);
    let ok = 0;

    for (const l of relevant) {
        if (l.kind === 'original') {
            add(`NOT REPLACED (original thumbnail shown): ${pattern(l.finalUrl)}`, l.finalUrl);
        } else if (l.kind === 'replaced') {
            if (l.frame !== frame) {
                // YouTube itself sometimes shows auto frames; only judge the ones the extension chose.
                if (l.redirected) add(`WRONG FRAME (expected frame ${frame}): ${pattern(l.finalUrl)}`, l.finalUrl);
            } else if (isBroken(l) && !recovered.has(l.videoId)) {
                add(`REPLACEMENT BROKEN (${l.failure ?? `HTTP ${l.status}`}, shows as grey tile): ${pattern(l.requestedUrl)} -> ${pattern(l.finalUrl)}`, l.requestedUrl);
            } else if (!isBroken(l)) {
                ok++;
            }
        } else if (l.kind === 'live' && isBroken(l)) {
            add(`LIVE THUMBNAIL BROKEN (${l.failure ?? `HTTP ${l.status}`}, live streams have no frames): ${pattern(l.requestedUrl)} -> ${pattern(l.finalUrl)}`, l.requestedUrl);
        } else if (l.kind === 'fallback' && isBroken(l)) {
            add(`FALLBACK BROKEN (${l.failure ?? `HTTP ${l.status}`}): ${pattern(l.finalUrl)}`, l.finalUrl);
        }
    }

    const count = (kind: ThumbnailKind) => relevant.filter(l => l.kind === kind).length;
    const summary = `${ok} thumbnails correctly replaced with frame ${frame}`
        + ` (${count('live')} live kept as original, ${recovered.size} fell back to original because the frame doesn't exist)`;
    testInfo.annotations.push({ type: 'thumbnails', description: summary });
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
