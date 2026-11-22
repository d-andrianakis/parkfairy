import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { addMarket, HAS_DATABASE, removeMarket } from '../support/db';
import { EMAIL_OUTBOX, WEB_URL } from '../support/env';
import {
  expectAccessible,
  ownVisitor,
  registerAndSignIn,
  trackCspViolations,
  uniqueEmail,
} from '../support/fixtures';

// Feature: pricing help (5A.6). The landing pages' earnings estimator (a GET form, from an area's
// real bookings, with its assumptions shown) and the price suggested on the owner's prices step
// (the middle of live listings nearby, filled in only on a press). Thessaloniki airport, which no
// other spec searches, gets a small market of its own for the run.

test.use(ownVisitor);

const MARKET = `smoke-market-${randomUUID().slice(0, 8)}`;
const AREA = 'thessalonikiAirport';

test.describe('pricing help', () => {
  // One worker, so the market goes in once (a beforeAll runs in every worker).
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(async () => {
    if (!HAS_DATABASE) return;
    // A run stopped before its afterAll leaves its market behind: never two at once.
    await removeMarket('smoke-market');
    await addMarket(MARKET, AREA);
  });
  test.afterAll(async () => {
    if (HAS_DATABASE) await removeMarket(MARKET);
  });

  test('the home page says booking is open, and estimates what a space earns', async ({ page }) => {
    test.skip(!HAS_DATABASE, 'The market is put in by hand');
    const csp = await trackCspViolations(page);
    await page.goto('/en');
    // The stale "coming soon" copy is gone.
    await expect(
      page.getByText('Book and pay online, then head to your named space.'),
    ).toBeVisible();
    await expect(page.getByText(/coming soon|when online booking opens/)).toHaveCount(0);

    const form = page.getByRole('form', { name: 'What could your space earn?' });
    await form.getByLabel('Area').selectOption(AREA);
    await form.getByLabel('Spaces you would list').selectOption('3');
    await form.getByRole('button', { name: 'Estimate' }).click();

    await expect(page).toHaveURL(`/en?area=${AREA}&spaces=3#estimate`);
    const answer = page.locator('#estimate');
    await expect(answer).toBeFocused();
    await expect(answer.getByRole('heading')).toHaveText('3 spaces in Thessaloniki Airport');
    await expect(answer).toContainText(/About €[\d,]+ a month/);
    await expect(answer).toContainText(
      'From live listings in Thessaloniki Airport, over the last 90 days:',
    );
    await expect(answer).toContainText(/booked for about [\d.]+ hours? a day on average/);
    // No count of listings: two answers' difference would be one listing's bookings.
    await expect(answer).not.toContainText(/\d+ live listings/);
    await expect(answer).toContainText('Parkfairy keeps 10% of each booking');
    await expect(answer).toContainText('not a promise');
    // The form keeps what was asked.
    await expect(form.getByLabel('Area')).toHaveValue(AREA);
    await expect(form.getByLabel('Spaces you would list')).toHaveValue('3');
    await expectAccessible(page);
    expect(await csp()).toEqual([]);
  });

  test('in Greek at a phone’s width, without JavaScript, and for an area with too little', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 320, height: 640 },
    });
    const page = await context.newPage();
    try {
      await page.goto('/el/owner');
      const form = page.getByRole('form', {
        name: 'Πόσα θα μπορούσε να σας αποφέρει ο χώρος σας;',
      });
      await form.getByLabel('Περιοχή').selectOption('glyfada');
      await form.getByRole('button', { name: 'Υπολογισμός' }).click();
      await expect(page).toHaveURL(/\/el\/owner\?area=glyfada&spaces=1#estimate$/);
      await expect(page.locator('#estimate')).toBeVisible();
      // The browser itself moves the focus to the fragment: no script needed.
      await expect(page.locator('#estimate')).toBeFocused();
      // Glyfada has no bookings in the demo data: it says so rather than make a figure up. (A run
      // with bookings there would show one instead; either way the answer is in words.)
      await expect(page.locator('#estimate')).toContainText(
        /Δεν υπάρχουν ακόμη αρκετές κρατήσεις|Περίπου .+ τον μήνα/,
      );
      // Nothing wider than the screen.
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width).toBeLessThanOrEqual(320);
      // Axe needs scripts: accessibility.smoke.ts checks this page in both languages.

      // Asked without an area: what is missing, not an error page.
      await page.goto('/el/owner?spaces=2');
      await expect(page.locator('#estimate')).toContainText('Επιλέξτε περιοχή');
    } finally {
      await context.close();
    }
  });

  test('the public figures refuse an unknown area', async ({ page }) => {
    expect(
      (
        await page.request.get('/api/v1/parking/earnings-estimate', { params: { area: 'x' } })
      ).status(),
    ).toBe(400);
    // Nothing broken by a hand-edited link either.
    const response = await page.goto('/en?area=atlantis&spaces=999');
    expect(response?.status()).toBe(200);
    await expect(page.locator('#estimate')).toContainText('Choose an area to see an estimate.');
  });

  test('an owner is shown nearby prices on the prices step, and fills them in with a press', async ({
    page,
  }) => {
    test.skip(!EMAIL_OUTBOX, 'A new account needs its confirmation email');
    test.skip(!HAS_DATABASE, 'The market is put in by hand');
    test.setTimeout(120_000);
    await registerAndSignIn(page, uniqueEmail('pricing-help'), 'Pricing Help');
    const headers = { origin: WEB_URL };
    const created = await page.request.post('/api/v1/owner/listings', { headers });
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };

    // Not anyone else's to ask about.
    expect(
      (await page.request.get(`/api/v1/owner/listings/${randomUUID()}/price-suggestion`)).status(),
    ).toBe(404);

    // A draft with no place has nothing to compare with.
    await page.goto(`/en/owner/listings/${id}/prices`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Prices nearby' })).toHaveCount(0);

    // Its pin in the middle of the market.
    expect(
      (
        await page.request.patch(`/api/v1/owner/listings/${id}/location`, {
          headers,
          data: { areaId: AREA, latitude: 40.55, longitude: 22.972 },
        })
      ).ok(),
    ).toBe(true);
    await page.goto(`/en/owner/listings/${id}/prices`);
    const box = page.getByRole('region', { name: 'Prices nearby' });
    // 300, 400 and 500 cents an hour: the middle is €4.00.
    await expect(box).toContainText('3 live listings within 1 km typically charge €4.00 an hour');
    const hourly = page.getByLabel('Hourly rate (€)');
    await expect(hourly).toHaveValue('');
    await box.getByRole('button', { name: 'Use this price' }).click();
    await expect(hourly).toHaveValue('4.00');
    await expect(page.getByText('Filled in €4.00 an hour. Save to keep it.')).toBeAttached();
    await expectAccessible(page);
  });
});
