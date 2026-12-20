import { expect, test } from '@playwright/test';
import { adminTab, enterAs, openCourt, openTour, pickDay, switchTo, tourStep } from './helpers';

const slots = (page: import('@playwright/test').Page) => page.getByRole('listbox', { name: 'Time slots' }).getByRole('option');

test.describe('player', () => {
  test('books an open slot, gets a signed QR pass and the tour ticks off', async ({ page }) => {
    await enterAs(page, 'player');
    await expect(page.getByRole('heading', { name: 'Discover courts' })).toBeVisible();
    await expect(page.getByText(/Ranked by match score/)).toBeVisible();
    await openCourt(page, 0);
    await pickDay(page, 3);
    const open = slots(page).filter({ hasText: 'MVR' }).first();
    await open.click();
    await page.getByRole('button', { name: /^Book slot \d\d:\d\d/ }).click();
    const pass = page.getByRole('dialog', { name: 'QR check-in pass' });
    await expect(pass.getByRole('img', { name: /QR code for booking/ })).toHaveAttribute('data-qr-token', /^cp1\./);
    await expect(pass.getByRole('link', { name: 'Google Calendar' })).toHaveAttribute('href', /calendar\.google\.com/);
    await pass.getByRole('button', { name: 'Done' }).click();
    // The pass that pops up after booking does not count as "Show your QR pass"; opening it yourself does.
    await expect(page.getByRole('button', { name: /Guided tour/ })).toContainText('1/5');
    await page.getByRole('button', { name: 'Show QR pass' }).click();
    await expect(page.getByRole('dialog', { name: 'QR check-in pass' })).toBeVisible();
    await page.getByRole('dialog', { name: 'QR check-in pass' }).getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('button', { name: /Guided tour/ })).toContainText('2/5');
    await openTour(page);
    await expect(tourStep(page, 'Book a court')).toHaveClass(/bg-primary-subtle/);
    await expect(tourStep(page, 'Show your QR pass')).toHaveClass(/bg-primary-subtle/);
  });

  test('joins a waitlist as #1, receives a live offer with a countdown and claims it', async ({ page }) => {
    await enterAs(page, 'player');
    // Find a full slot where we would be first in line: only then does the demo holder cancel.
    let found = false;
    await openCourt(page, 0);
    // Start tomorrow: the sample player already holds a booking around "now", and the engine never offers a slot that overlaps a booking you hold.
    for (let d = 1; d <= 6 && !found; d++) {
      await pickDay(page, d);
      const full = slots(page).filter({ hasText: 'waitlist' });
      for (let i = 0; i < Math.min(await full.count(), 8) && !found; i++) {
        await full.nth(i).click();
        await expect(full.nth(i)).toHaveAttribute('aria-selected', 'true');
        if (/#1\b/.test(await full.nth(i).innerText())) found = true;
      }
    }
    expect(found, 'a full slot with an empty queue exists in the sample data').toBe(true);
    await page.getByRole('button', { name: /Join waitlist/ }).last().click();
    const confirm = page.getByRole('dialog').getByRole('button', { name: /join/i });
    if (await confirm.count()) await confirm.first().click();
    await expect(page.getByText('A cancelled slot opened for you').first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: /Waitlists/ }).first().click();
    await expect(page.getByText('left to claim')).toBeVisible();
    await expect(page.getByText(/Offer · \d\d:\d\d left · until \d\d:\d\d/)).toBeVisible();
    // The big countdown and the "until" clock time come from one timestamp: they must agree to the minute.
    const left = (await page.getByRole('timer').first().innerText()).trim().split(':').map(Number) as [number, number];
    const until = (await page.getByText(/Hold ends \d\d:\d\d/).first().innerText()).match(/(\d\d):(\d\d)/)!;
    const fmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Indian/Maldives' });
    const expected = fmt.format(Date.now() + (left[0] * 60 + left[1]) * 1000 + 59_000);
    const diff = Math.abs(Number(until[1]) * 60 + Number(until[2]) - (Number(expected.slice(0, 2)) * 60 + Number(expected.slice(3))));
    expect(diff).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'Claim slot' }).click();
    await expect(page.getByRole('dialog', { name: 'QR check-in pass' })).toBeVisible();
  });
});

test.describe('facility admin', () => {
  test('drills into the heat map, re-runs the forecast, decides a price, checks a player in and verifies the audit log', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await expect(page.getByRole('heading', { name: 'Operations hub' })).toBeVisible();
    await expect(page.getByText('Blocked overlaps (7 days)')).toBeVisible();
    await expect(page.getByText(/Double-booking rate 0\.0%/)).toBeVisible();
    const heat = page.getByRole('table', { name: 'Occupancy heat map' });
    await heat.locator('button[data-cell]:not(:disabled)').nth(30).click();
    await expect(page.getByRole('dialog', { name: 'Heat map drill-down' })).toBeVisible();
    await page.keyboard.press('Escape');
    await openTour(page);
    await expect(tourStep(page, 'Inspect a busy hour')).toHaveClass(/bg-primary-subtle/);
    await page.keyboard.press('Escape');
    await adminTab(page, /Forecast/);
    await page.getByRole('button', { name: 'Re-run', exact: true }).click();
    await expect(page.getByText('MAE').first()).toBeVisible();
    await adminTab(page, /Pricing/);
    await expect(page.getByText('Draft · pending approval').first()).toBeVisible();
    const approve = page.getByRole('button', { name: /^Approve/ }).first();
    await approve.scrollIntoViewIfNeeded();
    await approve.click();
    await openTour(page);
    await expect(tourStep(page, 'Decide on a price change')).toHaveClass(/bg-primary-subtle/);
    await page.keyboard.press('Escape');
    await adminTab(page, /Check-in/);
    await page.getByRole('button', { name: 'Use a sample pass' }).click();
    await expect(page.getByText(/Checked in/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Verify now' }).click();
    await expect(page.getByText('Audit chain intact')).toBeVisible();
    await expect(page.getByRole('button', { name: /Guided tour/ })).toContainText('5/6');
  });

  test('a player never sees the admin pages', async ({ page }) => {
    await enterAs(page, 'player');
    await expect(page.getByRole('link', { name: 'Operations hub' })).toHaveCount(0);
    await switchTo(page, 'Facility admin');
    await expect(page.getByRole('link', { name: 'Operations hub' }).first()).toBeVisible();
  });
});

test('super admin can switch facility; Reset restores the sample data and tour', async ({ page }) => {
  await enterAs(page, 'super admin');
  const facility = page.getByRole('combobox', { name: /Facility/ });
  await facility.selectOption({ index: 3 });
  await openTour(page);
  await expect(tourStep(page, 'Switch facility')).toHaveClass(/bg-primary-subtle/);
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByText('Demo reset')).toBeVisible();
  await expect(page.getByRole('button', { name: /Guided tour/ })).toContainText('0/6');
});

test('@responsive discover and admin fit this viewport', async ({ page }) => {
  await enterAs(page, 'player');
  await expect(page.getByRole('heading', { name: 'Discover courts' })).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(1);
  await switchTo(page, 'Facility admin');
  await expect(page.getByRole('table', { name: 'Occupancy heat map' })).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(1);
});
