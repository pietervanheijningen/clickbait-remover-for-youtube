// Titles are re-cased on every page type, and every format renders correctly.
import { hasLogin, test } from '../fixtures';
import { PAGES } from '../lib/pages';
import { expectTitlesFormatted, type TitleFormat } from '../lib/titles';
import { scrollDown } from '../lib/youtube';

for (const p of PAGES.filter(p => p.titles)) {
    const tag = p.platforms.map(x => `@${x}`);

    test.describe(`titles: ${p.name}`, () => {
        test.use({ login: !!p.login });
        test.skip(!!p.login && !hasLogin(), 'needs a YouTube login: see auth/README.md');

        test('re-cased with default format (capitalise sentence)', { tag }, async ({ page, open, platform }, testInfo) => {
            await open(p.path);
            if (p.scroll) await scrollDown(page, 2);
            await expectTitlesFormatted(page, platform, 'capitalize_first_letter', testInfo);
        });
    });
}

const FORMATS: TitleFormat[] = ['lowercase', 'capitalise_words', 'default'];

test.describe('titles: every format on search results', () => {
    for (const format of FORMATS) {
        test(`format '${format}'`, { tag: ['@desktop', '@mobile'] }, async ({ ext, page, open, platform }, testInfo) => {
            await ext.setSetting('video_title_format', format);
            await open('/results?search_query=minecraft');
            await expectTitlesFormatted(page, platform, format, testInfo);
        });
    }
});
