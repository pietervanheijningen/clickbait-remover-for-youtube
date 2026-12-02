// Thumbnails are replaced on every page type, on first load and after infinite scroll.
import { expect, hasLogin, test } from '../fixtures';
import { PAGES } from '../lib/pages';
import { expectNoBrokenThumbnails, expectThumbnailsReplaced, waitForThumbnails } from '../lib/thumbnails';
import { playPastAds, scrollDown } from '../lib/youtube';

for (const p of PAGES) {
    const tag = p.platforms.map(x => `@${x}`);

    test.describe(`thumbnails: ${p.name}`, () => {
        test.use({ login: !!p.login });
        test.skip(!!p.login && !hasLogin(), 'needs a YouTube login: see auth/README.md');

        test('replaced on page load', { tag }, async ({ page, open, thumbs, platform }, testInfo) => {
            await open(p.path);
            await waitForThumbnails(page, thumbs, { min: p.minThumbnails ?? (platform === 'mobile' ? 2 : 4) });
            await expectThumbnailsReplaced(await thumbs.loads(), { expected: 'hq1', ignoreVideoIds: p.ignoreVideoIds }, testInfo);
            await expectNoBrokenThumbnails(page);
        });

        if (p.scroll) {
            test('replaced after scrolling (lazy loaded)', { tag }, async ({ page, open, thumbs, platform }, testInfo) => {
                await open(p.path);
                await waitForThumbnails(page, thumbs, { min: p.minThumbnails ?? (platform === 'mobile' ? 2 : 4) });
                const mark = thumbs.mark();
                await scrollDown(page, 5);
                await waitForThumbnails(page, thumbs, { since: mark, min: 3 });
                await expectThumbnailsReplaced(await thumbs.loads(mark), { expected: 'hq1', ignoreVideoIds: p.ignoreVideoIds }, testInfo);
                await expectNoBrokenThumbnails(page);
            });
        }
    });
}

test.describe('thumbnails: end-screen video wall', () => {
    test('replaced when a video ends', { tag: ['@desktop'] }, async ({ page, open, thumbs, platform }, testInfo) => {
        const id = 'jNQXAC9IVRw'; // "Me at the zoo", 19 seconds
        await open(`/watch?v=${id}`);
        const video = page.locator('video.html5-main-video');
        await video.waitFor({ state: 'attached' });
        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration || 0), {
            message: 'video never got a duration — is playback blocked (ads / bot check)?',
            timeout: 30_000,
        }).toBeGreaterThan(5);
        const mark = thumbs.mark();
        await video.evaluate((v: HTMLVideoElement) => { v.muted = true; v.currentTime = v.duration - 1; return v.play(); });
        // With autoplay on, YouTube shows the "up next" card (and later the stills grid) instead of the old video wall.
        await page.locator('#movie_player.ended-mode').waitFor({ state: 'attached', timeout: 30_000 });
        await page.locator('.ytp-autonav-endscreen-upnext-thumbnail, .ytp-modern-videowall-still-image, .ytp-videowall-still-image').first().waitFor({ state: 'attached', timeout: 10_000 });
        await waitForThumbnails(page, thumbs, { since: mark, min: 1 });
        await expectThumbnailsReplaced(await thumbs.loads(mark), { expected: 'hq1', ignoreVideoIds: [id] }, testInfo);
    });
});

// End-screen elements creators place over the last seconds of a video ("end cards").
// Their image is a CSS background (.ytp-ce-covering-image), loaded from vi_webp/<id>/maxresdefault.webp.
test.describe('thumbnails: end cards', () => {
    // A long MrBeast video: they always have end cards. Replace it if it loses them.
    const id = '6C-xmYnZ_Rc';
    test('replaced, and switched live', { tag: ['@desktop'] }, async ({ ext, page, open, thumbs }, testInfo) => {
        test.setTimeout(240_000);
        await open(`/watch?v=${id}`);
        await playPastAds(page);
        // Paused near the end: the cards show, and the video can't end and autoplay the next one.
        await page.evaluate(() => { const v = document.querySelector<HTMLVideoElement>('#movie_player video')!; v.pause(); v.currentTime = v.duration - 15; });
        const card = page.locator('.ytp-ce-video .ytp-ce-covering-image').first();
        await card.waitFor({ state: 'attached', timeout: 30_000 });
        const cardVideoId = (await card.getAttribute('style'))?.match(/\/vi(?:_webp)?\/([^/]+)\//)?.[1];
        expect(cardVideoId, 'end card should show a video thumbnail').toBeTruthy();

        await waitForThumbnails(page, thumbs, { min: 1 });
        const cardLoads = (await thumbs.loads()).filter(l => l.videoId === cardVideoId);
        expect(cardLoads.length, 'the end card thumbnail should have been requested').toBeGreaterThan(0);
        await expectThumbnailsReplaced(cardLoads, { expected: 'hq1' }, testInfo);

        // Switching the setting updates the card that is already on screen.
        const mark = thumbs.mark();
        await ext.setSetting('preferred_thumbnail_file', 'hq3');
        await page.bringToFront();
        await expect.poll(async () => (await thumbs.loads(mark)).filter(l => l.videoId === cardVideoId && l.frame === '3' && !l.failure && (l.status ?? 200) < 400).length, {
            message: 'the end card should switch to frame 3 without a reload',
            timeout: 15_000,
        }).toBeGreaterThan(0);
    });
});
