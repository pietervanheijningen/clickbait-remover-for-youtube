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

        const check = (original: string, rendered: string): boolean => {
            switch (format) {
                case 'default':
                    return rendered === original;
                case 'lowercase':
                    return !hasUpper(rendered);
                case 'capitalize_first_letter': {
                    // ::first-letter: the first letter/number (plus leading punctuation) is uppercased, the rest lowercase.
                    const i = rendered.search(/[\p{L}\p{N}]/u);
                    if (i < 0) return true;
                    return !isLower(rendered[i]) && !hasUpper(rendered.slice(i + 1));
                }
                case 'capitalise_words':
                    // Every word starts with a non-lowercase letter, no uppercase letters inside words.
                    return !/\p{L}\p{Lu}/u.test(rendered)
                        && rendered.split(' ').every(w => !/^\p{Ll}/u.test(w));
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
                const rendered = norm((el as HTMLElement).innerText ?? '');
                const ok = check(original, rendered);
                if (ok && markOk) (el as HTMLElement).dataset.cbrTitle = '1';
                results.push({ selector, original, rendered, ok });
            }
        }
        return results;
    }, { selectors: selectors ?? TITLE_SELECTORS[platform], format, markOk });
}

export async function expectTitlesFormatted(page: Page, platform: Platform, format: TitleFormat, testInfo: TestInfo, { min = 3, attach = true, ...options }: TitleOptions & { min?: number; attach?: boolean } = {}) {
    let results: TitleResult[] = [];
    await expect.poll(async () => (results = await collectTitles(page, platform, format, options)).length, {
        message: `expected at least ${min} video titles matching the test's TITLE_SELECTORS — has YouTube's markup changed?`,
        timeout: 20_000,
    }).toBeGreaterThanOrEqual(min);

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
