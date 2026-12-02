// Launches a browser with the extension loaded, and drives its settings
// through the real options popup (opened in a tab).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, expect, firefox, type BrowserContext, type Page } from '@playwright/test';
import { FirefoxAddon } from './firefox-rdp';

export type BrowserName = 'chromium' | 'firefox';
export type Platform = 'desktop' | 'mobile';

export type Settings = {
    preferred_thumbnail_file: 'hq1' | 'hq2' | 'hq3' | 'hqdefault';
    video_title_format: 'lowercase' | 'capitalize_first_letter' | 'capitalise_words' | 'default';
};
export type SettingKey = keyof Settings;

export const DEFAULT_SETTINGS: Settings = {
    preferred_thumbnail_file: 'hq1',
    video_title_format: 'capitalize_first_letter',
};

// Repo root, mounted read-only at /ext in Docker. Falls back to the parent dir for local runs.
const EXTENSION_SRC = process.env.EXTENSION_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Same file list as createZips.sh, so we test exactly what gets shipped.
const EXTENSION_FILES = ['_locales', 'images', 'js', 'options_popup.html'];
const FIREFOX_MANIFEST = process.env.FIREFOX_MANIFEST ?? 'firefox_manifest.json';

const FIREFOX_ANDROID_UA = 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0';

function stageExtension(browserName: BrowserName): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `cbr-ext-${browserName}-`));
    for (const f of EXTENSION_FILES) fs.cpSync(path.join(EXTENSION_SRC, f), path.join(dir, f), { recursive: true });
    const manifest = browserName === 'firefox' ? FIREFOX_MANIFEST : 'manifest.json';
    fs.copyFileSync(path.join(EXTENSION_SRC, manifest), path.join(dir, 'manifest.json'));
    return dir;
}

function contextOptions(browserName: BrowserName, platform: Platform) {
    const common = { locale: 'en-US', timezoneId: 'UTC' };
    if (platform === 'desktop') return { ...common, viewport: { width: 1400, height: 900 } };
    if (browserName === 'chromium') {
        const { defaultBrowserType: _ignored, ...pixel } = devices['Pixel 7'];
        return { ...common, ...pixel };
    }
    // Playwright's Firefox has no `isMobile`; emulate Firefox for Android via UA + viewport + touch.
    return {
        ...common,
        viewport: { width: 412, height: 839 },
        deviceScaleFactor: 2.625,
        hasTouch: true,
        userAgent: FIREFOX_ANDROID_UA,
    };
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
            const { port } = srv.address() as net.AddressInfo;
            srv.close(() => resolve(port));
        });
        srv.on('error', reject);
    });
}

const SETTING_KEYS = JSON.stringify(Object.keys(DEFAULT_SETTINGS));

export class ExtensionBrowser {
    private constructor(
        readonly context: BrowserContext,
        readonly browserName: BrowserName,
        readonly platform: Platform,
        /** e.g. chrome-extension://<id>/ or moz-extension://<uuid>/ */
        readonly baseUrl: string,
        private readonly cleanupDirs: string[],
        private readonly firefoxAddon: FirefoxAddon | null = null,
    ) {}

    static async launch(browserName: BrowserName, platform: Platform): Promise<ExtensionBrowser> {
        const extDir = stageExtension(browserName);
        const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), `cbr-profile-${browserName}-`));
        const options = contextOptions(browserName, platform);

        if (browserName === 'chromium') {
            const context = await chromium.launchPersistentContext(profileDir, {
                ...options,
                channel: 'chromium', // full Chromium in new headless mode: supports extensions
                args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
            });
            const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 15_000 });
            const id = new URL(worker.url()).host;
            return new ExtensionBrowser(context, browserName, platform, `chrome-extension://${id}/`, [extDir, profileDir]);
        }

        const port = await freePort();
        const context = await firefox.launchPersistentContext(profileDir, {
            ...options,
            args: ['-start-debugger-server', String(port)],
            firefoxUserPrefs: {
                'devtools.debugger.remote-enabled': true,
                'devtools.debugger.prompt-connection': false,
            },
        });
        try {
            const addon = await FirefoxAddon.install(port, extDir);
            return new ExtensionBrowser(context, browserName, platform, addon.baseUrl, [extDir, profileDir], addon);
        } catch (e) {
            await context.close();
            throw e;
        }
    }

    get popupUrl() {
        return `${this.baseUrl}options_popup.html`;
    }

    /**
     * Whether the options popup can be opened as a tab and clicked.
     * Playwright's Firefox can't navigate to moz-extension:// pages, so on Firefox
     * settings are written to storage directly (which is all the popup does).
     */
    get canOpenPopup() {
        return this.browserName === 'chromium';
    }

    /** Opens the options popup as a tab. Caller closes it. */
    async openPopup(): Promise<Page> {
        if (!this.canOpenPopup) throw new Error('Opening the popup is not supported in Playwright Firefox');
        const page = await this.context.newPage();
        await page.goto(this.popupUrl);
        return page;
    }

    /** Runs an (async) JS expression inside the extension and returns its JSON result. */
    async evaluate<T>(expression: string): Promise<T> {
        if (this.firefoxAddon) return this.firefoxAddon.evaluate<T>(expression);
        const popup = await this.openPopup();
        try {
            return await popup.evaluate(expression) as T;
        } finally {
            await popup.close();
        }
    }

    getSettings(): Promise<Partial<Settings>> {
        return this.evaluate(`new Promise(r => chrome.storage.sync.get(${SETTING_KEYS}, r))`);
    }

    /** Changes a setting: by clicking the popup radio (Chrome) or writing storage like the popup does (Firefox). */
    async setSetting<K extends SettingKey>(key: K, value: Settings[K]): Promise<void> {
        if (this.canOpenPopup) {
            const popup = await this.openPopup();
            try {
                await popup.locator(`input[name="${key}"][value="${value}"]`).check();
            } finally {
                await popup.close();
            }
        } else {
            await this.evaluate(`new Promise(r => chrome.storage.sync.set(${JSON.stringify({ [key]: value })}, () => r(true)))`);
        }
        await expect.poll(async () => (await this.getSettings())[key], {
            message: `storage.sync.${key} should become ${value}`,
        }).toBe(value);
    }

    /**
     * Waits until the extension has written its defaults and (if thumbnails are
     * enabled) installed its redirect rule. Returns a problem description
     * instead of throwing, so title tests still run when the background script is broken.
     */
    async waitUntilReady(timeoutMs = 10_000): Promise<string | null> {
        const deadline = Date.now() + timeoutMs;
        let state: { settings: Partial<Settings>; redirectRules: number } | undefined;
        while (Date.now() < deadline) {
            state = await this.evaluate(`(async () => {
                const settings = await new Promise(r => chrome.storage.sync.get(${SETTING_KEYS}, r));
                const dnr = globalThis.chrome && chrome.declarativeNetRequest;
                const redirectRules = dnr && dnr.getDynamicRules ? (await dnr.getDynamicRules()).length : -1;
                return { settings, redirectRules };
            })()`);
            const s = state!.settings;
            const thumbsOk = s.preferred_thumbnail_file === 'hqdefault' || state!.redirectRules > 0;
            if (s.preferred_thumbnail_file && s.video_title_format && thumbsOk) return null;
            if (state!.redirectRules === -1) break; // will never become ready
            await new Promise(r => setTimeout(r, 250));
        }
        const why = state?.redirectRules === -1 ? ' (declarativeNetRequest API not available)' : '';
        return `Extension not ready after ${timeoutMs}ms${why}: ${JSON.stringify(state)}`;
    }

    async close() {
        this.firefoxAddon?.close();
        await this.context.close().catch(() => {});
        for (const d of this.cleanupDirs) fs.rmSync(d, { recursive: true, force: true });
    }
}
