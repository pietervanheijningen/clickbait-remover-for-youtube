// The popup works, and changing a setting updates YouTube tabs that are already open.
import { DEFAULT_SETTINGS } from '../lib/extension';
import { expect, hasLogin, test } from '../fixtures';
import { waitForThumbnails } from '../lib/thumbnails';
import { collectTitles, expectTitlesFormatted } from '../lib/titles';
import { scrollDown } from '../lib/youtube';

const tag = ['@desktop', '@mobile'];
const SEARCH = '/results?search_query=minecraft';

test('defaults are set on install', { tag }, async ({ ext }) => {
    expect(await ext.getSettings()).toEqual(DEFAULT_SETTINGS);
});

test('popup shows and remembers the selected options', { tag }, async ({ ext }) => {
    test.skip(!ext.canOpenPopup, "Playwright's Firefox can't open moz-extension:// pages");
    let popup = await ext.openPopup();
    await expect(popup.locator('#preferred_thumbnail_file_hq1')).toBeChecked();
    await expect(popup.locator('#video_title_format_capitalize_first_letter')).toBeChecked();
    await expect(popup.locator('[data-localize="__MSG_whereToGrabTheThumbnailImage__"]')).toHaveText(/thumbnail/i);
    await expect(popup.locator('#version'), 'version number + changelog link').toHaveText(/^v\d+\.\d+(\.\d+)? · what's new$/);
    await popup.close();

    await ext.setSetting('preferred_thumbnail_file', 'hq3');
    await ext.setSetting('video_title_format', 'lowercase');

    popup = await ext.openPopup();
    await expect(popup.locator('#preferred_thumbnail_file_hq3')).toBeChecked();
    await expect(popup.locator('#video_title_format_lowercase')).toBeChecked();
    await popup.close();
});

test('switching thumbnail frame updates an open page', { tag }, async ({ ext, page, open, thumbs }) => {
    await open(SEARCH);
    await waitForThumbnails(page, thumbs, { min: 4 });

    // Mark the <img>s whose image the extension already replaced with hq1.
    // (Thumbnail types the extension doesn't handle at all are covered by thumbnails.spec.ts.)
    const replacedSrcs = (await thumbs.loads()).filter(l => l.kind === 'replaced' && l.redirected).map(l => l.requestedUrl);
    expect(replacedSrcs.length, 'some thumbnails should be replaced before switching').toBeGreaterThan(0);
    await page.evaluate(srcs => {
        for (const img of document.querySelectorAll('img')) if (srcs.includes(img.src)) img.dataset.cbrTest = 'replaced';
    }, replacedSrcs);

    const mark = thumbs.mark();
    await ext.setSetting('preferred_thumbnail_file', 'hq2');
    await page.bringToFront();

    // Images already on the page are swapped in place...
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('img[data-cbr-test]')]
        .map(img => img.src.match(/\/([^/?]+)(\?|$)/)?.[1])
        .filter(file => !/^(hq|oar|maxres)2\./.test(file ?? ''))), {
        message: 'already-replaced thumbnails should switch to hq2 without a reload',
    }).toEqual([]);

    // ...and nothing loaded afterwards (including by scrolling) still uses hq1.
    await scrollDown(page, 3);
    await waitForThumbnails(page, thumbs, { since: mark, min: 3 });
    const after = (await thumbs.loads(mark)).filter(l => l.kind === 'replaced' && l.redirected);
    expect(after.filter(l => l.frame !== '2').map(l => l.finalUrl), 'replaced thumbnails loaded after the switch should be frame 2').toEqual([]);
    expect(after.length).toBeGreaterThan(0);
});

test("switching thumbnails to 'do not modify' restores originals on an open page", { tag }, async ({ ext, page, open, thumbs }) => {
    await open(SEARCH);
    await waitForThumbnails(page, thumbs, { min: 4 });

    const mark = thumbs.mark();
    await ext.setSetting('preferred_thumbnail_file', 'hqdefault');
    await page.bringToFront();
    await scrollDown(page, 3);
    await waitForThumbnails(page, thumbs, { since: mark, min: 3 });

    const loads = await thumbs.loads(mark);
    // oar2 is excluded: YouTube itself serves it as the Shorts cover (and Firefox can't show us redirects).
    const replaced = loads.filter(l => l.kind === 'replaced' && l.redirected && !l.file.startsWith('oar2.'));
    expect(replaced.map(l => l.finalUrl), "no thumbnails should be replaced after choosing 'do not modify'").toEqual([]);
    expect(loads.filter(l => l.kind === 'original').length).toBeGreaterThan(0);
});

// Switching back to 'do not modify' must restore the exact cover YouTube used. Guessing it from the
// frame name breaks Shorts whose cover is oar2.jpg: they have no oardefault.jpg (grey 120x90 tile).
const RESTORE_PAGES = [
    { name: 'search', path: SEARCH, login: false },
    { name: 'subscriptions shorts', path: '/feed/subscriptions/shorts', login: true },
];
for (const p of RESTORE_PAGES) {
    test.describe(`'do not modify' after another frame: ${p.name}`, () => {
        test.use({ login: p.login });
        test.skip(p.login && !hasLogin(), 'needs a YouTube login: see auth/README.md');

        test('restores working originals', { tag }, async ({ ext, page, open, thumbs }) => {
            await ext.setSetting('preferred_thumbnail_file', 'hq2');
            await open(p.path);
            await waitForThumbnails(page, thumbs, { min: 3 });

            const mark = thumbs.mark();
            await ext.setSetting('preferred_thumbnail_file', 'hqdefault');
            await page.bringToFront();
            await waitForThumbnails(page, thumbs, { since: mark, min: 3 }); // the images on screen are reloaded
            await expect.poll(() => page.evaluate(() => [...document.images]
                .filter(img => img.complete && /ytimg\.com\/vi(_webp)?\//.test(img.src)) // lazy images may never load
                .filter(img => img.naturalWidth === 0 || (img.naturalWidth === 120 && img.naturalHeight === 90)
                    || /\/(hq[123]|oar[13]|maxres[123])\.(jpg|webp)/.test(img.src)) // oar2 is often the cover itself
                .map(img => `${img.naturalWidth}x${img.naturalHeight} ${img.src.split('?')[0]}`)), {
                message: "after switching to 'do not modify', every thumbnail should show its original cover (not a frame or a grey tile)",
                timeout: 20_000,
            }).toEqual([]);
        });
    });
}

test('switching title format updates an open page', { tag }, async ({ ext, page, open, platform }, testInfo) => {
    await open(SEARCH);
    // Only follow titles that were formatted correctly before switching; which
    // title types aren't handled at all is covered by titles.spec.ts.
    // Wait for the CSS to be applied before marking (Firefox injects it after the page renders).
    await expect.poll(async () => (await collectTitles(page, platform, 'capitalize_first_letter', { markOk: true })).filter(t => t.ok).length,
        { message: 'some titles should be formatted before switching', timeout: 20_000 }).toBeGreaterThan(2);
    const marked = { selectors: ['[data-cbr-title]'], attach: false };

    for (const format of ['lowercase', 'capitalise_words', 'default', 'capitalize_first_letter'] as const) {
        await test.step(`switch to '${format}'`, async () => {
            await ext.setSetting('video_title_format', format);
            await page.bringToFront();
            // expectTitlesFormatted polls until the titles switch (or 20 s pass).
            await expectTitlesFormatted(page, platform, format, testInfo, marked);
        });
    }
});
