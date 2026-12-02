// YouTube helpers: consent/language cookies, optional login cookies, navigation, scrolling.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import type { Platform } from './extension';

const AUTH_DIR = process.env.AUTH_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'auth');
const COOKIES_FILE = path.join(AUTH_DIR, 'cookies.txt');

type Cookie = Parameters<BrowserContext['addCookies']>[0][number];

export function hostFor(platform: Platform) {
    return platform === 'mobile' ? 'https://m.youtube.com' : 'https://www.youtube.com';
}

/** True when the user supplied YouTube login cookies (see auth/README.md). */
export function hasLogin(): boolean {
    return fs.existsSync(COOKIES_FILE);
}

/** Parses a Netscape cookies.txt (as exported by "Get cookies.txt LOCALLY" or yt-dlp). */
function loadLoginCookies(): Cookie[] {
    const cookies: Cookie[] = [];
    for (let line of fs.readFileSync(COOKIES_FILE, 'utf8').split(/\r?\n/)) {
        let httpOnly = false;
        if (line.startsWith('#HttpOnly_')) {
            httpOnly = true;
            line = line.slice('#HttpOnly_'.length);
        }
        if (!line.trim() || line.startsWith('#')) continue;
        const [domain, , cookiePath, secure, expires, name, ...value] = line.split('\t');
        if (!name || !/(^|\.)(youtube|google)\.com$/.test(domain)) continue;
        const exp = Number(expires);
        cookies.push({
            name,
            value: value.join('\t'),
            domain,
            path: cookiePath || '/',
            secure: secure === 'TRUE',
            httpOnly,
            sameSite: 'Lax',
            expires: exp > 0 ? exp : -1,
        });
    }
    return cookies;
}

export async function prepareContext(context: BrowserContext, { login }: { login: boolean }) {
    const base = { domain: '.youtube.com', path: '/', secure: true, sameSite: 'Lax' as const };
    await context.addCookies([
        // "Reject all" on the EU consent screen, and force English UI so selectors/text are stable.
        { ...base, name: 'SOCS', value: 'CAI' },
        { ...base, name: 'PREF', value: 'hl=en&gl=US&f6=40000000' },
    ]);
    if (login) await context.addCookies(loadLoginCookies());
}

/** Navigates to a YouTube path and gets past the consent screen if it still shows up. */
export async function gotoYouTube(page: Page, platform: Platform, urlPath: string) {
    await page.goto(hostFor(platform) + urlPath, { waitUntil: 'domcontentloaded' });
    if (new URL(page.url()).host.startsWith('consent.')) {
        await page.getByRole('button', { name: /reject all/i }).first().click();
        await page.waitForURL(/youtube\.com/);
    }
    // Consent dialog rendered inside the page (seen on some regions).
    const reject = page.locator('ytd-consent-bump-v2-lightbox, ytm-consent-bump-v2-renderer').getByRole('button', { name: /reject/i });
    if (await reject.first().isVisible().catch(() => false)) await reject.first().click();
}

/** Scrolls down to trigger lazy loading / infinite scroll. */
export async function scrollDown(page: Page, times = 4) {
    for (let i = 0; i < times; i++) {
        await page.evaluate(() => window.scrollBy(0, window.innerHeight * 2));
        await page.waitForTimeout(1200);
    }
}

/** Starts the watch page's video (muted) and waits until any pre-roll ads are over. */
export async function playPastAds(page: Page, { timeout = 120_000 } = {}) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        const state = await page.evaluate(() => {
            const video = document.querySelector<HTMLVideoElement>('#movie_player video, video');
            if (video) {
                video.muted = true;
                if (video.paused) video.play().catch(() => {});
            }
            const ad = !!document.querySelector('#movie_player')?.className.includes('ad-showing');
            return { ad, playing: !!video && !video.paused && video.currentTime > 0.5 && video.duration > 0 };
        });
        if (!state.ad && state.playing) return;
        await page.locator('.ytp-skip-ad-button, .ytp-ad-skip-button-modern').first().click({ timeout: 500 }).catch(() => {});
        await page.waitForTimeout(1000);
    }
    throw new Error('the video never started playing (ads or a bot check?)');
}
