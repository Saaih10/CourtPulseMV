import { expect, type Page } from '@playwright/test';

export type Role = 'player' | 'facility admin' | 'super admin';

/** Opens the demo and enters through the one-click role picker. */
export async function enterAs(page: Page, role: Role) {
  // Against the real stack the database is shared, so every test starts from freshly seeded sample data.
  if (process.env.E2E_REAL) {
    const r = await page.request.post('/api/demo/reset');
    expect(r.ok(), 'demo reset').toBe(true);
  }
  await page.goto('/');
  const who = role === 'facility admin' ? 'admin · hulhumalé' : role;
  await page.getByRole('button', { name: new RegExp(`Enter as ${who}`, 'i') }).click({ force: true }); // the card lifts on hover; under load Playwright can wait forever for it to hold still
  await expect(page.getByRole('button', { name: /Viewing as/ })).toBeVisible();
}

/** Switches role from the demo bar without signing out. */
export async function switchTo(page: Page, label: 'Player' | 'Facility admin' | 'Facility admin · Malé' | 'Super admin') {
  const full = label === 'Facility admin' ? 'Facility admin · Hulhumalé' : label;
  await page.getByRole('button', { name: /Viewing as/ }).click();
  await page.getByRole('menuitem', { name: new RegExp(full) }).click();
  await expect(page.getByRole('button', { name: new RegExp(`Viewing as ${full}`) })).toBeVisible();
}

export const tourStep = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });

/** Opens the Court Details drawer for the nth court in the directory and returns the drawer locator. */
export async function openCourt(page: Page, index = 0) {
  await page.getByRole('list', { name: 'Court directory' }).getByRole('listitem').nth(index).click();
  const drawer = page.getByLabel('Court details');
  await expect(drawer.getByRole('listbox', { name: 'Time slots' }).getByRole('option').first()).toBeVisible();
  return drawer;
}

/** Picks a day tab inside the drawer (0 = today). */
export async function pickDay(page: Page, index: number) {
  const drawer = page.getByLabel('Court details');
  await drawer.getByRole('tablist', { name: 'Day' }).getByRole('tab').nth(index).click();
  await expect(drawer.getByRole('listbox', { name: 'Time slots' }).getByRole('option').first()).toBeVisible();
}

/** Opens an admin hub tab by name. */
export async function adminTab(page: Page, name: RegExp | string) {
  await page.getByRole('tablist').getByRole('tab', { name }).click();
}

/** Opens the Guided tour panel (it is closed by default so the demo bar stays one line). */
export async function openTour(page: Page) {
  const btn = page.getByRole('button', { name: /Guided tour/ });
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await expect(page.getByRole('region', { name: 'Guided tour' })).toBeVisible();
}
