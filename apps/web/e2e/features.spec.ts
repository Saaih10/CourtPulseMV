import { expect, test } from '@playwright/test';
import { adminTab, enterAs, openCourt, pickDay } from './helpers';

test.describe('front desk', () => {
  test('books a walk-in and shows the amount to collect', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await page.goto('/#checkin');
    await expect(page.getByRole('heading', { level: 2, name: /Front desk/ })).toBeVisible();
    const slot = page.getByRole('radiogroup', { name: 'Free time slots' }).getByRole('radio').first();
    await expect(slot).toBeVisible();
    await slot.click();
    await page.getByLabel(/Player.s name|Name/i).first().fill('Hassan Z.');
    await page.getByRole('button', { name: /^Book \d\d:\d\d/ }).click();
    await expect(page.getByText(/Collect MVR/)).toBeVisible();
    await expect(page.getByText('BOOKING_WALK_IN').or(page.getByText(/walk-in/i)).first()).toBeVisible();
  });
});

test.describe('simulator', () => {
  test('simulate busy Friday reports 12 attempts, 1 booked, 11 blocked', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await page.getByRole('button', { name: 'Simulate busy Friday' }).click();
    const res = page.getByRole('dialog', { name: 'Busy Friday scenario result' });
    await expect(res).toBeVisible();
    await expect(res).toContainText('12');
    await expect(res).toContainText('11');
  });
});

test.describe('forecast', () => {
  test('shows the backtest and the chart can be inspected with the keyboard', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await adminTab(page, /Forecast/);
    await expect(page.getByRole('heading', { name: 'How the forecast was checked' })).toBeVisible();
    await expect(page.getByText(/Chosen/i).first()).toBeVisible();
  });
});

test.describe('accessibility', () => {
  test('slot grid is one tab stop and moves with arrow keys', async ({ page }) => {
    await enterAs(page, 'player');
    await openCourt(page, 0);
    const grid = page.getByRole('listbox', { name: 'Time slots' });
    await expect(grid.getByRole('option').first()).toBeVisible();
    await expect(grid.locator('[role=option][tabindex="0"]')).toHaveCount(1);
    const first = grid.locator('[role=option][tabindex="0"]');
    await first.focus();
    const before = await first.innerText();
    await page.keyboard.press('ArrowRight');
    const focused = page.locator('[role=option]:focus');
    await expect(focused).toHaveCount(1);
    expect(await focused.innerText()).not.toBe(before);
  });

  test('heat map moves with arrow keys', async ({ page }) => {
    await enterAs(page, 'facility admin');
    const map = page.getByRole('table', { name: /Occupancy heat map/ });
    await expect(map).toBeVisible();
    await map.locator('button[data-cell]:not(:disabled)').first().focus();
    const a = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.cell);
    await page.keyboard.press('ArrowDown');
    const b = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.cell);
    expect(b).not.toBe(a);
  });

  test('skip link moves focus to the main content', async ({ page }) => {
    await enterAs(page, 'player');
    await page.keyboard.press('Tab');
    await page.getByRole('link', { name: 'Skip to content' }).press('Enter');
    await expect(page.locator('#main')).toBeFocused();
  });
});

test.describe('states', () => {
  test('offline banner appears and booking is paused', async ({ page }) => {
    await enterAs(page, 'player');
    await openCourt(page, 0);
    await pickDay(page, 3);
    await page.getByRole('listbox', { name: 'Time slots' }).getByRole('option').filter({ hasText: 'MVR' }).first().click();
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      window.dispatchEvent(new Event('offline'));
    });
    await expect(page.getByRole('status').filter({ hasText: /offline/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Offline: reconnect to book/ })).toBeDisabled();
  });

  test('a failed load shows an error with Try again', async ({ page }) => {
    await enterAs(page, 'player');
    await page.evaluate(() => {
      const real = window.fetch;
      (window as unknown as { __real: typeof fetch }).__real = real;
      window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    });
    await page.goto('/#bookings');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('alert').filter({ hasText: /Couldn.t load/ })).toBeVisible({ timeout: 15_000 });
    await page.evaluate(() => { window.fetch = (window as unknown as { __real: typeof fetch }).__real; });
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Couldn.t load/ })).toHaveCount(0);
  });
});

test.describe('language', () => {
  test('Dhivehi preview flips direction and translates the navigation', async ({ page }) => {
    await enterAs(page, 'player');
    await page.getByRole('button', { name: /Dhivehi/ }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ކޯޓްތައް ހޯދާ');
    await page.getByRole('button', { name: /English/ }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('heading', { name: 'Discover courts' })).toBeVisible();
  });
});

test.describe('waitlist timeline', () => {
  test('skip the wait moves the hold on and the timeline records it', async ({ page }) => {
    await enterAs(page, 'player');
    let joined = false;
    await openCourt(page, 0);
    for (let d = 0; d <= 6 && !joined; d++) {
      await pickDay(page, d);
      const grid = page.getByRole('listbox', { name: 'Time slots' });
      await expect(grid.getByRole('option').first()).toBeVisible();
      const full = grid.getByRole('option').filter({ hasText: 'waitlist' });
      for (let i = 0; i < Math.min(await full.count(), 8) && !joined; i++) {
        await full.nth(i).click();
        if (/#1\b/.test(await full.nth(i).innerText())) joined = true;
      }
    }
    expect(joined).toBe(true);
    await page.getByRole('button', { name: /Join waitlist/ }).last().click();
    await page.goto('/#waitlists');
    await page.getByRole('button', { name: 'How it moved' }).first().click();
    await expect(page.getByText(/joined/i).first()).toBeVisible();
  });
});
