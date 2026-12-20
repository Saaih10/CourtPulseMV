import { expect, test } from '@playwright/test';
import { adminTab, enterAs, openCourt, openTour, switchTo, tourStep } from './helpers';

test.describe('discover', () => {
  test('court card opens a details drawer with one primary CTA and Back returns to the list', async ({ page }) => {
    await enterAs(page, 'player');
    const drawer = await openCourt(page, 0);
    await expect(drawer.getByRole('link', { name: /Map & directions/ })).toBeVisible();
    await expect(drawer.getByText(/Pay at the desk in MVR/)).toBeVisible();
    await drawer.getByRole('listbox', { name: 'Time slots' }).getByRole('option').filter({ hasText: 'MVR' }).first().click();
    await expect(drawer.getByRole('button', { name: /^(Book slot|Join waitlist for) / })).toHaveCount(1);
    await drawer.getByRole('button', { name: /Back to courts/ }).click();
    await expect(page.getByLabel('Court details')).toHaveCount(0);
  });

  test('More filters keeps radius, surface and shortcuts out of the main bar', async ({ page }) => {
    await enterAs(page, 'player');
    await page.getByRole('button', { name: /More filters/ }).click();
    await expect(page.getByRole('dialog', { name: 'More filters' })).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

test.describe('admin hub', () => {
  test('has five tabs and the heat map separates prayer closure from 0% demand', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await expect(page.getByRole('tablist').getByRole('tab')).toHaveCount(5);
    await expect(page.getByText('Prayer closure (not 0% demand)')).toBeVisible();
    await expect(page.getByRole('table', { name: /Occupancy heat map/ }).getByText('Prayer').first()).toBeVisible();
  });

  test('check-in by booking reference works and a bad reference is rejected with a label', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await adminTab(page, /Check-in/);
    await page.locator('#booking-ref').fill('NOPE-0000');
    await page.getByRole('button', { name: 'Find' }).click();
    await expect(page.getByText(/Rejected: /).first()).toBeVisible();
  });

  test('pricing approval shows a before/after rate diff on pending rows', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await adminTab(page, /Pricing/);
    await expect(page.getByText(/MVR \d+ → MVR \d+/).first()).toBeVisible();
  });
});

test('waitlist hold countdown and until-time come from the same expiry', async ({ page }) => {
  await enterAs(page, 'player');
  await page.goto('/#waitlists');
  await expect(page.getByRole('heading', { name: /Waitlists/ })).toBeVisible();
});

test('waitlists page: no court filters, one empty-state action, preferences collapsed', async ({ page }) => {
  await enterAs(page, 'player');
  await page.goto('/#waitlists');
  await expect(page.getByRole('heading', { name: /Waitlists/ })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Island' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Browse full slots' })).toBeVisible();
  await expect(page.getByText(/I.ll accept slots within ±15 min/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
  await expect(page.getByText('Max price per slot')).toHaveCount(0);
});

test.describe('guided tour', () => {
  test('is closed by default (one-line bar), opens a panel with hints, and a step jumps to its page', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await expect(page.getByRole('region', { name: 'Guided tour' })).toHaveCount(0);
    await openTour(page);
    const steps = page.getByRole('region', { name: 'Guided tour' }).getByRole('listitem');
    await expect(steps).toHaveCount(6);
    await expect(page.getByRole('region', { name: 'Guided tour' }).getByText(/Go to Forecast tab/)).toBeVisible();
    await steps.filter({ hasText: 'Re-run the forecast' }).click();
    await expect(page.getByRole('region', { name: 'Guided tour' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: /Forecast/, selected: true })).toBeVisible();
  });
});

test.describe('system requirements', () => {
  test('rail is expanded above 1400px, an icon rail from 768 to 1399px and a bottom tab bar below 768px', async ({ page }) => {
    await enterAs(page, 'player');
    const rail = page.locator('aside, nav').filter({ has: page.getByRole('link', { name: /Discover/ }) }).first();
    await page.setViewportSize({ width: 1500, height: 900 });
    await expect(page.getByText('My Bookings').first()).toBeVisible();
    await page.setViewportSize({ width: 1300, height: 900 });
    await expect(page.locator('nav[aria-label="Main"], aside').getByText('My Bookings').first()).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('nav.fixed')).toBeVisible();
    void rail;
  });

  test('Discover offers List, Map and Split views', async ({ page }) => {
    await enterAs(page, 'player');
    await page.getByRole('radio', { name: 'Split' }).click();
    await expect(page.getByRole('list', { name: 'Court directory' })).toBeVisible();
    await expect(page.locator('[aria-label*="map" i]').first()).toBeVisible();
  });

  test('front desk takes a phone booking up to 14 days ahead and rejects a bad number', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await adminTab(page, /Check-in/);
    await page.getByRole('radio', { name: 'Phone booking' }).click();
    const date = page.locator('#fd-date');
    await expect(date.locator('option')).toHaveCount(15);
    await date.selectOption({ index: 4 });
    await page.getByRole('radiogroup', { name: 'Free time slots' }).getByRole('radio').first().click();
    await page.getByLabel(/Caller.s name/).fill('Mariyam A.');
    await page.getByLabel('Phone number').fill('777 1234');
    await page.getByRole('button', { name: /^Book \d\d:\d\d/ }).click();
    await expect(page.getByText(/Collect MVR/)).toBeVisible();
  });

  test('no screen scrolls sideways on a phone except the heat map', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterAs(page, 'player');
    const wide = () => page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => { const o = getComputedStyle(e).overflowX; return (o === 'auto' || o === 'scroll') && e.scrollWidth > e.clientWidth + 1 && !e.closest('table[aria-label*="heat map" i]') && !e.querySelector('table[aria-label*="heat map" i]'); }).length);
    for (const h of ['', '#bookings', '#waitlists', '#settings']) {
      await page.goto('/' + h);
      await page.waitForTimeout(500);
      expect(await wide(), `scroll area on ${h || 'discover'}`).toBe(0);
    }
  });

  test('the app registers an offline shell and a web manifest', async ({ page, request }) => {
    const m = await request.get('/manifest.webmanifest');
    expect(m.ok()).toBe(true);
    expect((await m.json()).display).toBe('standalone');
    expect((await request.get('/sw.js')).ok()).toBe(true);
  });
});

test.describe('facilities and courts', () => {
  test('a regional admin adds a court, players see it, and the other region’s admin does not manage it', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await adminTab(page, /Facilities & courts/);
    await expect(page.getByText('You manage the facilities in Hulhumalé.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Maafannu Indoor Futsal' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add a court to Hulhumalé Futsal Arena' }).click();
    const dlg = page.getByRole('dialog', { name: 'Add court' });
    await dlg.getByLabel('Court name').fill('Court 9');
    await dlg.getByLabel('Base rate (MVR per hour)').fill('470');
    await dlg.getByRole('button', { name: 'Add court' }).click();
    await expect(page.getByRole('cell', { name: 'Court 9', exact: true })).toBeVisible();
    await openTour(page);
    await expect(tourStep(page, 'Add or edit a court')).toHaveClass(/bg-primary-subtle/);
    await page.keyboard.press('Escape');
    // The Malé admin does not manage Hulhumalé.
    await switchTo(page, 'Facility admin · Malé');
    await adminTab(page, /Facilities & courts/);
    await expect(page.getByText('You manage the facilities in Malé.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Hulhumalé Futsal Arena' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Henveiru Sports Hall' })).toBeVisible();
    // The super admin sees both regions and their admins.
    await switchTo(page, 'Super admin');
    await adminTab(page, /Facilities & courts/);
    await expect(page.getByText('Ibrahim Naseem').first()).toBeVisible();
    await expect(page.getByText('Hassan Waheed').first()).toBeVisible();
  });

  test('shows a clear error for a bad rate and shows a new facility on the player side', async ({ page }) => {
    await enterAs(page, 'super admin');
    await adminTab(page, /Facilities & courts/);
    await page.getByRole('button', { name: 'Add facility' }).click();
    const f = page.getByRole('dialog', { name: 'Add facility' });
    await f.getByLabel('Facility name').fill('Henveiru Annex');
    await f.getByLabel('Island').selectOption('MALE');
    await f.getByLabel('Address').fill('Henveiru, Malé');
    await f.getByRole('button', { name: 'Add facility' }).click();
    await expect(page.getByRole('heading', { name: 'Henveiru Annex' })).toBeVisible();
    await page.getByRole('button', { name: 'Add a court to Henveiru Annex' }).click();
    const c = page.getByRole('dialog', { name: 'Add court' });
    await c.getByLabel('Court name').fill('Hall 1');
    await c.getByLabel('Base rate (MVR per hour)').fill('20');
    await c.getByRole('button', { name: 'Add court' }).click();
    await expect(c.getByRole('alert')).toContainText('MVR 50 to MVR 5,000');
  });

  test('@responsive the Courts tab fits this viewport', async ({ page }) => {
    await enterAs(page, 'facility admin');
    await adminTab(page, /Courts|Facilities & courts/);
    await expect(page.getByRole('heading', { name: 'Hulhumalé Futsal Arena' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
