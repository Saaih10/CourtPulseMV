import { chromium } from '@playwright/test';

/** Loads the sign-in page once so Vite has compiled everything before the first test starts its clock. */
export default async function warmup() {
  const base = process.env.E2E_BASE_URL ?? 'http://localhost:3100';
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome' });
  const page = await browser.newPage();
  await page.goto(base, { timeout: 180_000 });
  await page.getByRole('heading', { name: /Choose who you want to be/ }).waitFor({ timeout: 180_000 });
  await browser.close();
}
