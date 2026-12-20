import { defineConfig, devices } from '@playwright/test';

/**
 * E2E tests run against the built demo (`pnpm build`), served by `vite preview`.
 * Uses the installed Google Chrome (set PW_CHANNEL=chromium after `npx playwright install chromium` instead).
 */
const channel = process.env.PW_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  webServer: { command: 'pnpm exec vite preview --port 3100 --strictPort', url: 'http://localhost:3100', reuseExistingServer: true },
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3100', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1440, height: 900 } } },
    { name: 'laptop-1280', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1280, height: 800 } }, grep: /@responsive/ },
    { name: 'tablet-1024', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1024, height: 768 } }, grep: /@responsive/ },
    { name: 'mobile-390', use: { ...devices['Pixel 7'], channel, viewport: { width: 390, height: 844 } }, grep: /@responsive|@mobile/ },
  ],
});
