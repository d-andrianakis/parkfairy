import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';

import { HAS_DATABASE, publishListing, unpublishListing } from '../support/db';
import { EMAIL_OUTBOX, WEB_URL } from '../support/env';
import {
  expectAccessible,
  ownDriver,
  ownVisitor,
  registerAndSignIn,
  trackCspViolations,
  uniqueEmail,
} from '../support/fixtures';
import { athensDay, athensInstant, listingWithStaff } from '../support/listings';

// Feature: request-to-book (5A.8, #94–#97). An owner switches a live listing to take requests; a
// driver's press sends one, which the listing's owners accept (a booking) or decline with a reason,
// and the driver reads which. The money (an authorisation captured or called off), the deadline,
// the limits and the races are the API's integration tests; here is the path across the pages, in
// both languages, on the stand-in of a local run (#33).

test.use(ownVisitor);

const headers = { origin: WEB_URL };

/** No part of the page runs off a phone's screen. */
async function fitsTheScreen(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.body.clientWidth),
  ).toBeLessThanOrEqual(0);
}

test('an owner takes requests, accepts one and declines another, and the driver reads each', async ({
  browser,
  page,
}) => {
  test.skip(!EMAIL_OUTBOX, 'New accounts need their confirmation emails');
  test.skip(!HAS_DATABASE, 'Putting a listing live is done by hand');
  test.setTimeout(420_000);

  await registerAndSignIn(page, uniqueEmail('req-owner'), 'Owner Requests');
  const name = `Γκαράζ αιτημάτων ${randomUUID().slice(0, 6)}`;
  const { id: listingId, slug } = await listingWithStaff(page, name, { spaces: ['Q1', 'Q2'] });
  await publishListing(listingId);
  const { context, page: driver } = await ownDriver(browser, 'req-driver');
  const stranger = await ownDriver(browser, 'req-stranger');
  const csp = await trackCspViolations(driver);

  try {
    const probe = await driver.request.get(`/api/v1/parking/${slug}`);
    test.skip(
      !((await probe.json()) as { bookingOpen: boolean }).bookingOpen,
      'Bookings are confirmed without payment locally only',
    );

    // The owner switches the live listing to requests, from its bookings page.
    await page.goto(`/en/owner/listings/${listingId}/bookings`);
    const mode = page.getByRole('region', { name: 'How drivers book' });
    await expect(mode.getByRole('radio', { name: 'Instant booking' })).toBeChecked();
    await mode.getByRole('radio', { name: 'Request to book' }).check();
    await mode.getByRole('button', { name: 'Save' }).click();
    await expect(mode.getByRole('status')).toHaveText(/Saved: new bookings need your answer\./);
    await expect(page.getByText('No requests are waiting for an answer.')).toBeVisible();
    await expectAccessible(page);

    // The listing page says so before anyone chooses a space; search can leave it out.
    const day = athensDay(27);
    const start = athensInstant(day, '10:00');
    const end = athensInstant(day, '12:00');
    await driver.goto(`/en/parking/${slug}`);
    await expect(
      driver.getByText(/The owner accepts or declines each booking within 24 hours/),
    ).toBeVisible();
    const detail = (await (
      await driver.request.get(`/api/v1/parking/${slug}`, { params: { start, end } })
    ).json()) as { bookingMode: string; spaces: { id: string; label: string }[] };
    expect(detail.bookingMode).toBe('request');

    // Search near it: labelled in words, and left out when only instant booking is asked for.
    const near = `latitude=35.3387&longitude=25.1442&startDate=${day}&startTime=10%3A00&endDate=${day}&endTime=12%3A00`;
    await driver.goto(`/en/search?${near}`);
    const card = driver.getByRole('listitem').filter({ hasText: name });
    await expect(card.getByText('Request to book', { exact: true })).toBeVisible();
    await driver.goto(`/en/search?${near}&instant=true`);
    await expect(driver.getByRole('checkbox', { name: 'Instant booking only' })).toBeChecked();
    await expect(driver.getByText(name)).toHaveCount(0);

    // Two requests from one driver: held as any booking is, then sent from the booking's page.
    const ask = async (spaceId: string | undefined) => {
      const held = await driver.request.post('/api/v1/bookings', {
        headers,
        data: { listing: slug, spaceId, start, end },
      });
      expect(held.status()).toBe(201);
      return ((await held.json()) as { id: string }).id;
    };
    const first = await ask(detail.spaces[0]?.id);
    await driver.goto(`/en/bookings/${first}`);
    await expect(
      driver.getByText(/This parking takes requests: the owner answers within 24 hours/),
    ).toBeVisible();
    await driver.getByRole('textbox', { name: 'Number plate' }).fill('ΙΚΒ-1234');
    await driver.getByRole('button', { name: 'Send request' }).click();
    await expect(driver.getByRole('heading', { name: 'Request sent' })).toBeFocused();
    await expect(driver.getByRole('heading', { level: 1 })).toHaveText('Your booking request');
    await expect(driver.getByText(/The owner has until .* to answer\./)).toBeVisible();
    await expect(driver.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
    await expectAccessible(driver);

    const second = await ask(detail.spaces[1]?.id);
    const confirmed = await driver.request.post(`/api/v1/bookings/${second}/confirm`, {
      headers,
      data: { vehiclePlate: 'ΙΚΒ-5678' },
    });
    expect(confirmed.status()).toBe(200);
    const { reference: secondReference } = (await confirmed.json()) as { reference: string };

    // In Greek on a phone, the driver's page and the owner's list: nothing runs off the screen.
    await driver.setViewportSize({ width: 320, height: 800 });
    await driver.goto(`/el/bookings/${first}`);
    await expect(driver.getByRole('heading', { level: 1 })).toHaveText('Το αίτημα κράτησής σας');
    await fitsTheScreen(driver);
    await expectAccessible(driver);
    await driver.setViewportSize({ width: 1280, height: 800 });
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/el/owner/listings/${listingId}/bookings`);
    await expect(page.getByRole('heading', { name: 'Αιτήματα προς απάντηση' })).toBeVisible();
    await fitsTheScreen(page);
    await expectAccessible(page);
    // The decline form open, its longest reason the widest thing on the card.
    await page
      .getByRole('button', { name: /^Απόρριψη αιτήματος / })
      .first()
      .click();
    await page.getByRole('combobox').first().selectOption('space_unavailable');
    await fitsTheScreen(page);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // A stranger can neither read the requests nor answer one.
    expect(
      (await stranger.page.request.get(`/api/v1/owner/listings/${listingId}/requests`)).status(),
    ).toBe(404);
    expect(
      (
        await stranger.page.request.post(
          `/api/v1/owner/listings/${listingId}/requests/${first}/accept`,
          { headers },
        )
      ).status(),
    ).toBe(404);

    // The owner accepts the first: a booking, with its notice taking the focus.
    await page.goto(`/en/owner/listings/${listingId}/bookings`);
    const requests = page.getByRole('region', { name: 'Requests to answer' });
    await expect(requests.getByRole('heading', { level: 3 })).toHaveCount(2);
    await expect(requests.getByText('IKB1234')).toBeVisible();
    const firstCard = requests.getByRole('listitem').filter({ hasText: 'IKB1234' });
    await firstCard.getByRole('button', { name: /^Accept request / }).click();
    await expect(
      page.getByRole('heading', { name: /accepted: the driver is charged/ }),
    ).toBeFocused();
    await expect(requests.getByRole('heading', { level: 3 })).toHaveCount(1);
    await expectAccessible(page);

    // And declines the second, with a reason the driver will read.
    await requests.getByRole('button', { name: `Decline request ${secondReference}` }).click();
    const reason = page.getByRole('combobox', {
      name: `Why are you declining request ${secondReference}?`,
    });
    await expect(reason).toBeFocused();
    await reason.selectOption('vehicle_wont_fit');
    await page.getByRole('button', { name: `Decline request ${secondReference}` }).click();
    await expect(page.getByRole('heading', { name: /declined: nothing is charged/ })).toBeFocused();
    await expect(page.getByText('No requests are waiting for an answer.')).toBeVisible();

    // The driver: the first a booking, the second declined with its reason.
    await driver.goto(`/en/bookings/${first}`);
    await expect(driver.getByRole('heading', { level: 1 })).toHaveText('Your booking');
    await expect(driver.getByText('Confirmed', { exact: true })).toBeVisible();
    await driver.goto(`/en/bookings/${second}`);
    await expect(driver.getByRole('heading', { level: 1 })).toHaveText('Request not accepted');
    await expect(driver.getByText(/your vehicle won’t fit the space/)).toBeVisible();
    await expect(driver.getByRole('link', { name: 'Find another space' })).toBeVisible();
    await expectAccessible(driver);
    await driver.goto(`/el/bookings/${second}`);
    await expect(driver.getByText(/το όχημά σας δεν χωράει στη θέση/)).toBeVisible();

    // A third request, withdrawn by the driver: gone from the owner's list, nothing charged.
    const third = await ask(detail.spaces[1]?.id);
    await driver.goto(`/en/bookings/${third}`);
    await driver.getByRole('textbox', { name: 'Number plate' }).fill('ΙΚΒ-9999');
    await driver.getByRole('button', { name: 'Send request' }).click();
    await expect(driver.getByRole('heading', { name: 'Request sent' })).toBeFocused();
    await driver.getByRole('button', { name: 'Withdraw request' }).click();
    await driver.getByRole('button', { name: 'Yes, withdraw it' }).click();
    await expect(driver.getByRole('heading', { level: 1 })).toHaveText('Request withdrawn');
    await expect(driver.getByText(/You withdrew this request\./)).toBeVisible();
    await expectAccessible(driver);
    await page.goto(`/en/owner/listings/${listingId}/bookings`);
    await expect(page.getByText('No requests are waiting for an answer.')).toBeVisible();

    // Back to instant: the next hold is a booking at once.
    await page.goto(`/en/owner/listings/${listingId}/bookings`);
    await mode.getByRole('radio', { name: 'Instant booking' }).check();
    await mode.getByRole('button', { name: 'Save' }).click();
    await expect(mode.getByRole('status')).toHaveText(/Saved: drivers book at once\./);

    expect(await csp()).toEqual([]);
  } finally {
    await unpublishListing(listingId);
    await context.close();
    await stranger.context.close();
  }
});

test('search can leave out the listings that take requests', async ({ page }) => {
  await page.goto('/en/search?area=syntagma&instant=true');
  await expect(page.getByRole('checkbox', { name: 'Instant booking only' })).toBeChecked();
  await expect(page.getByText('Request to book', { exact: true })).toHaveCount(0);
  await expectAccessible(page);
  await page.goto('/el/search?area=syntagma');
  await expect(page.getByRole('checkbox', { name: 'Μόνο άμεση κράτηση' })).not.toBeChecked();
});
