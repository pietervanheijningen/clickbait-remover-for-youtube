import { defineConfig } from '@playwright/test';

// Set by run.sh: one container per suite, each writing its own blob report.
const suite = process.env.SUITE ?? 'local';

export default defineConfig({
    testDir: './specs',
    fullyParallel: true,
    workers: Number(process.env.WORKERS ?? 4),
    // YouTube is a live site: one retry filters out network/AB-test flakes.
    retries: Number(process.env.RETRIES ?? 1),
    timeout: 120_000,
    expect: { timeout: 15_000 },
    outputDir: `results/artifacts/${suite}`,
    reporter: [
        ['list'],
        ['blob', { outputFile: `results/blob/${suite}.zip` }],
    ],
    use: {
        // Traces/screenshots are handled in fixtures.ts (persistent extension contexts).
        actionTimeout: 15_000,
        navigationTimeout: 45_000,
    },
    projects: [
        { name: 'chrome', grep: /@desktop/, use: { browserName: 'chromium', platform: 'desktop' } },
        { name: 'firefox', grep: /@desktop/, use: { browserName: 'firefox', platform: 'desktop' } },
        { name: 'chrome-mobile', grep: /@mobile/, use: { browserName: 'chromium', platform: 'mobile' } },
        { name: 'firefox-mobile', grep: /@mobile/, use: { browserName: 'firefox', platform: 'mobile' } },
    ],
});
