import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { HAS_DATABASE, publishListing, setStay, unpublishListing } from '../support/db';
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

// Feature: extending a stay under way (5A.5). A driver who needs more time chooses how much; the extra
// time is held for the same space and the same car, paid for and confirmed like any booking, and the stay
// goes on as one. The rules (the gap, races, who may, the money) are the API's integration tests; here is
// the path across the pages, in both languages.

test.use(ownVisitor);

const headers = { origin: WEB_URL };
const HOUR_MS = 3_600_000;

test('a driver extends a stay under way and the booking page carries it on', async ({
  browser,
  page,
}) => {
  test.skip(!EMAIL_OUTBOX, 'New accounts need their confirmation emails');
  test.skip(!HAS_DATABASE, 'Putting a listing live, and a stay under way, is done by hand');
  test.setTimeout(420_000);

  await registerAndSignIn(page, uniqueEmail('ext-owner'), 'Owner Extend');
  const name = `Γκαράζ επέκτασης ${randomUUID().slice(0, 6)}`;
  const { id: listingId, slug } = await listingWithStaff(page, name, { spaces: ['K1'] });
  await publishListing(listingId);
  const { context, page: driver } = await ownDriver(browser, 'ext-driver');
  const stranger = await ownDriver(browser, 'ext-stranger');
  const csp = await trackCspViolations(driver);

  try {
    const probe = await driver.request.get(`/api/v1/parking/${slug}`);
    test.skip(
      !((await probe.json()) as { bookingOpen: boolean }).bookingOpen,
      'Bookings are confirmed without payment locally only',
    );
    // A booking made as a driver does, then made to have begun half an hour ago and to end in an hour.
    const day = athensDay(26);
    const start = athensInstant(day, '10:00');
    const end = athensInstant(day, '12:00');
    const detail = (await (
      await driver.request.get(`/api/v1/parking/${slug}`, { params: { start, end } })
    ).json()) as { spaces: { id: string }[] };
    const held = await driver.request.post('/api/v1/bookings', {
      headers,
      data: { listing: slug, spaceId: detail.spaces[0]?.id, start, end },
    });
    expect(held.status()).toBe(201);
    const { id } = (await held.json()) as { id: string };
    const confirmed = await driver.request.post(`/api/v1/bookings/${id}/confirm`, {
      headers,
      data: { vehiclePlate: 'ΙΚΒ-1234' },
    });
    expect(confirmed.status()).toBe(200);
    const { reference } = (await confirmed.json()) as { reference: string };
    await setStay(reference, {
      startsAt: new Date(Date.now() - 30 * 60_000),
      endsAt: new Date(Date.now() + HOUR_MS),
    });

    // The offer: each time, what it costs, from where the stay ends.
    await driver.goto(`/en/bookings/${id}`);
    await expect(driver.getByRole('heading', { name: 'Need more time?' })).toBeVisible();
    const hour = driver.getByRole('radio', { name: /60 more minutes · €2\.00/ });
    await expect(hour).toBeVisible();
    await expectAccessible(driver);
    // The offer in Greek on a phone, its longest text: nothing runs off the screen.
    await driver.setViewportSize({ width: 320, height: 800 });
    await driver.goto(`/el/bookings/${id}`);
    await expect(
      driver.getByRole('heading', { name: 'Χρειάζεστε περισσότερο χρόνο;' }),
    ).toBeVisible();
    expect(
      await driver.evaluate(() => document.documentElement.scrollWidth - document.body.clientWidth),
    ).toBeLessThanOrEqual(0);
    await expectAccessible(driver);
    await driver.setViewportSize({ width: 1280, height: 800 });
    await driver.goto(`/en/bookings/${id}`);
    // A stranger can neither read the offer nor start one.
    expect((await stranger.page.request.get(`/api/v1/bookings/${id}/extension`)).status()).toBe(
      404,
    );
    expect(
      (
        await stranger.page.request.post(`/api/v1/bookings/${id}/extension`, {
          headers,
          data: { minutes: 60 },
        })
      ).status(),
    ).toBe(404);

    // Choosing holds the time and goes to that booking, which says what it extends and has the car in.
    await hour.check();
    await driver.getByRole('button', { name: 'Extend my stay' }).click();
    await expect(driver).toHaveURL(
      (url) => /^\/en\/bookings\/[0-9a-f-]{36}$/.test(url.pathname) && !url.pathname.endsWith(id),
    );
    await expect(driver.getByRole('heading', { level: 1 })).toHaveText('Complete your booking');
    await expect(driver.getByText(/This extends booking /)).toContainText(reference);
    await expect(driver.getByRole('textbox', { name: 'Number plate' })).toHaveValue('IKB1234');
    await expectAccessible(driver);

    // In Greek on a phone: the same page, nothing running off the screen.
    await driver.setViewportSize({ width: 320, height: 800 });
    await driver.goto(driver.url().replace('/en/', '/el/'));
    await expect(driver.getByText(/Αυτή η κράτηση παρατείνει/)).toBeVisible();
    expect(
      await driver.evaluate(() => document.documentElement.scrollWidth - document.body.clientWidth),
    ).toBeLessThanOrEqual(0);
    await expectAccessible(driver);
    await driver.setViewportSize({ width: 1280, height: 800 });
    await driver.goto(driver.url().replace('/el/', '/en/'));

    // Confirmed like any hold (the stand-in of a local run), and the stay says it was extended.
    await driver.getByRole('button', { name: 'Confirm booking' }).click();
    await expect(driver.getByText('Booking confirmed')).toBeVisible();
    await driver.goto(`/en/bookings/${id}`);
    await expect(driver.getByText(/This stay was extended: booking /)).toBeVisible();
    // There is nothing left to extend from here: the extension is the page to extend from.
    await expect(driver.getByRole('heading', { name: 'Need more time?' })).toHaveCount(0);
    await expectAccessible(driver);

    // The owner sees two bookings of one car in one space, back to back.
    await page.goto(`/en/owner/bookings?listing=${listingId}`);
    await expect(page.getByRole('heading', { level: 3 })).toHaveCount(2);
    await expectAccessible(page);

    expect(await csp()).toEqual([]);
  } finally {
    await unpublishListing(listingId);
    await context.close();
    await stranger.context.close();
  }
});
