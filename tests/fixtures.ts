// Test fixtures: every test gets a fresh browser profile with the extension
// installed (so settings never leak between tests), plus YouTube cookies.
import { test as base, type Page } from '@playwright/test';
import { ExtensionBrowser, type Platform } from './lib/extension';
import { ThumbnailTracker } from './lib/thumbnails';
import { gotoYouTube, hasLogin, prepareContext } from './lib/youtube';

type Options = {
    platform: Platform;
    /** Add the login cookies from auth/cookies.txt. */
    login: boolean;
};

type Fixtures = {
    ext: ExtensionBrowser;
    thumbs: ThumbnailTracker;
    /** Navigate to a YouTube path on the right host for this platform. */
    open: (path: string) => Promise<void>;
};

export const test = base.extend<Options & Fixtures>({
    platform: ['desktop', { option: true }],
    login: [false, { option: true }],

    ext: async ({ browserName, platform, login }, use, testInfo) => {
        const ext = await ExtensionBrowser.launch(browserName as 'chromium' | 'firefox', platform);
        const useLogin = hasLogin() && (login || process.env.LOGIN_EVERYWHERE === '1');
        await prepareContext(ext.context, { login: useLogin });
        if (useLogin) testInfo.annotations.push({ type: 'login', description: 'using auth/cookies.txt' });

        await ext.context.tracing.start({ screenshots: true, snapshots: true });
        const problem = await ext.waitUntilReady();
        if (problem) testInfo.annotations.push({ type: 'warning', description: problem });

        await use(ext);

        if (testInfo.status !== testInfo.expectedStatus) {
            const tracePath = testInfo.outputPath('trace.zip');
            await ext.context.tracing.stop({ path: tracePath }).catch(() => {});
            await testInfo.attach('trace', { path: tracePath, contentType: 'application/zip' }).catch(() => {});
        } else {
            await ext.context.tracing.stop().catch(() => {});
        }
        await ext.close();
    },

    context: async ({ ext }, use) => {
        await use(ext.context);
    },

    page: async ({ ext }, use, testInfo) => {
        const page: Page = ext.context.pages()[0] ?? await ext.context.newPage();
        await use(page);
        if (testInfo.status !== testInfo.expectedStatus && !page.isClosed()) {
            await testInfo.attach('screenshot', { body: await page.screenshot().catch(() => Buffer.alloc(0)), contentType: 'image/png' });
        }
    },

    thumbs: async ({ page, browserName }, use) => {
        await use(new ThumbnailTracker(page, browserName !== 'firefox'));
    },

    open: async ({ page, platform }, use) => {
        await use(path => gotoYouTube(page, platform, path));
    },
});

export { expect } from '@playwright/test';
export { hasLogin };
