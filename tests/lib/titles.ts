// Checks that video titles are rendered with the chosen casing.
//
// We compare what the browser *renders* (innerText applies CSS text-transform,
// including ::first-letter) against rules for each format. The selectors below
// are the test's own list of where YouTube puts video titles — deliberately
// independent from the extension's CSS, so missing selectors show up as failures.
import { expect, type Page, type TestInfo } from '@playwright/test';
import type { Platform, Settings } from './extension';

export type TitleFormat = Settings['video_title_format'];

export const TITLE_SELECTORS: Record<Platform, string[]> = {
    desktop: [
        '#video-title', // search results, playlist panel, older grids
        '.ytLockupMetadataViewModelTitle', // new lockup (home, sidebar, channel pages)
        '.yt-lockup-metadata-view-model__title', // kebab-case variant of the same
        '.shortsLockupViewModelHostMetadataTitle', // shorts shelf
        '.shortsLockupViewModelHostOutsideMetadataEndpoint',
        '#watch-card-title', // "watch card" hero in search results
        '.ytp-videowall-still-info-title', // end-screen video wall
        '.ytp-ce-video-title', // end-screen cards
    ],
    mobile: [
        '.media-item-headline', // search results, watch page related
        '.YtmCompactMediaItemHeadline', // channel pages
        '.compact-media-item-headline',
        '.shortsLockupViewModelHostMetadataTitle',
        '.shortsLockupViewModelHostOutsideMetadataEndpoint',
        '.watch-card-single-hero-title',
    ],
};

export type TitleResult = { selector: string; original: string; rendered: string; ok: boolean };

export type TitleOptions = {
    /** Override the selectors to check. */
    selectors?: string[];
    /** Tag correctly formatted titles with data-cbr-title, so later checks can target exactly them. */
    markOk?: boolean;
};

export async function collectTitles(page: Page, platform: Platform, format: TitleFormat, { selectors, markOk = false }: TitleOptions = {}): Promise<TitleResult[]> {
    return page.evaluate(({ selectors, format, markOk }) => {
        const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
        const isLower = (c: string) => /\p{Ll}/u.test(c);
        const hasUpper = (s: string) => /\p{Lu}/u.test(s);
        const isFirefox = CSS.supports('-moz-appearance', 'none');

        const check = (original: string, rendered: string, transformed: boolean): boolean => {
            switch (format) {
                case 'default':
                    return rendered === original;
                case 'lowercase':
                    return !hasUpper(rendered);
                case 'capitalize_first_letter': {
                    // ::first-letter uppercases the first letter, number or symbol (plus leading punctuation);
                    // the rest is lowercase. A leading emoji counts as that "first letter" (known CSS limit).
                    const m = rendered.match(/[\p{L}\p{N}\p{S}]/u);
                    if (!m) return true;
                    return !isLower(m[0]) && !hasUpper(rendered.slice(m.index! + m[0].length));
                }
                case 'capitalise_words':
                    // Known CSS limits (the extension stays CSS-only): ::first-line only capitalizes the first
                    // rendered line, and Firefox doesn't combine it with lowercase, so its first line keeps the
                    // original casing apart from the first letters ("TearCrafted", "ALL CAPS").
                    // So require: the CSS is applied, the first word is capitalized and, outside Firefox,
                    // no lowercase-then-uppercase mix inside words ("iPhone", "YouTube").
                    return transformed
                        && !/^\P{L}*\p{Ll}/u.test(rendered)
                        && (isFirefox || !/\p{Ll}\p{Lu}/u.test(rendered));
            }
        };

        const seen = new Set<Element>();
        const results: TitleResult[] = [];
        for (const selector of selectors) {
            for (const el of document.querySelectorAll(selector)) {
                const rect = el.getBoundingClientRect();
                if (rect.width === 0 || rect.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
                // Skip elements nested in (or the same as) one we already checked.
                if ([...seen].some(s => s === el || s.contains(el) || el.contains(s))) continue;
                seen.add(el);
                const original = norm(el.textContent ?? '');
                if (!/\p{L}/u.test(original)) continue;
                let rendered = norm((el as HTMLElement).innerText ?? '');
                // Chromium quirk: with ::first-line on an ellipsized title, innerText repeats the text
                // ("TitleTitle…title"). The first copy is what's actually shown.
                if (rendered.length > original.length + 1) rendered = rendered.slice(0, original.length);
                // Is any text-transform applied to the title (or the element inside it that the CSS targets)?
                const transformed = [el, ...el.querySelectorAll('*')].some(e => getComputedStyle(e).textTransform !== 'none');
                const ok = check(original, rendered, transformed);
                if (ok && markOk) (el as HTMLElement).dataset.cbrTitle = '1';
                results.push({ selector, original, rendered, ok });
            }
        }
        return results;
    }, { selectors: selectors ?? TITLE_SELECTORS[platform], format, markOk });
}

export async function expectTitlesFormatted(page: Page, platform: Platform, format: TitleFormat, testInfo: TestInfo, { min = 3, attach = true, ...options }: TitleOptions & { min?: number; attach?: boolean } = {}) {
    // Poll until every title is formatted: the content script's CSS can land after the page renders
    // (Firefox injects it later), and lazily rendered titles get styled a moment after they appear.
    let results: TitleResult[] = [];
    const deadline = Date.now() + 20_000;
    while (true) {
        try {
            results = await collectTitles(page, platform, format, options);
        } catch (e) {
            // YouTube sometimes reloads the page right after it loads (seen in Firefox): try again.
            if (!/Execution context was destroyed/.test(String(e)) || Date.now() > deadline) throw e;
            results = [];
        }
        if ((results.length >= min && results.every(r => r.ok)) || Date.now() > deadline) break;
        await page.waitForTimeout(500);
    }
    expect(results.length, `expected at least ${min} video titles matching the test's TITLE_SELECTORS — has YouTube's markup changed?`).toBeGreaterThanOrEqual(min);

    if (attach) await testInfo.attach('titles.json', { body: JSON.stringify(results, null, 2), contentType: 'application/json' });

    const bySelector = new Map<string, { ok: number; bad: TitleResult[] }>();
    for (const r of results) {
        const entry = bySelector.get(r.selector) ?? { ok: 0, bad: [] };
        if (r.ok) entry.ok++;
        else entry.bad.push(r);
        bySelector.set(r.selector, entry);
    }
    const bad = results.filter(r => !r.ok);
    const report = [...bySelector]
        .filter(([, e]) => e.bad.length)
        .map(([sel, e]) => `  ${sel}: ${e.bad.length} wrong, ${e.ok} ok\n      e.g. "${e.bad[0].original}" rendered as "${e.bad[0].rendered}"`)
        .join('\n');
    expect(bad.length, `${results.length - bad.length}/${results.length} titles rendered as '${format}'. Wrong:\n${report}`).toBe(0);
}
