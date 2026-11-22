import { randomUUID } from 'node:crypto';

import { expect, type Page, test } from '@playwright/test';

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

// Feature: "someone is in my space" (5A.4, #88). A driver arrives to find a car in their space. They say
// so from the booking page: moved to another free space of the listing, or, when none is free, refunded
// in full. The owner sees what was found. The rules (the window, the gap, vehicles, races, who is told)
// are the API's integration tests; here is the path across the pages, in both languages.

test.use(ownVisitor);

const headers = { origin: WEB_URL };
const HOUR_MS = 3_600_000;

/** Books a space as a driver does, through the API, then makes the stay begin ten minutes ago. */
async function bookedAndUnderWay(page: Page, slug: string, day: string, spaceLabel: string) {
  const start = athensInstant(day, '10:00');
  const end = athensInstant(day, '12:00');
  const detail = (await (
    await page.request.get(`/api/v1/parking/${slug}`, { params: { start, end } })
  ).json()) as { spaces: { id: string; label: string }[] };
  const space = detail.spaces.find((found) => found.label === spaceLabel);
  const held = await page.request.post('/api/v1/bookings', {
    headers,
    data: { listing: slug, spaceId: space?.id, start, end },
  });
  expect(held.status()).toBe(201);
  const { id } = (await held.json()) as { id: string };
  const confirmed = await page.request.post(`/api/v1/bookings/${id}/confirm`, {
    headers,
    data: { vehiclePlate: 'ΙΚΒ-1234' },
  });
  expect(confirmed.status()).toBe(200);
  const { reference } = (await confirmed.json()) as { reference: string };
  const startsAt = new Date(Date.now() - 10 * 60_000);
  await setStay(reference, { startsAt, endsAt: new Date(Date.now() + 2 * HOUR_MS) });
  return { id, reference };
}

test('a driver finds a car in their space: moved, or refunded when nothing is free', async ({
  browser,
  page,
}) => {
  test.skip(!EMAIL_OUTBOX, 'New accounts need their confirmation emails');
  test.skip(!HAS_DATABASE, 'Putting a listing live, and a stay under way, is done by hand');
  test.setTimeout(420_000);

  await registerAndSignIn(page, uniqueEmail('occ-owner'), 'Owner Occupied');
  const name = `Γκαράζ κατειλημμένης ${randomUUID().slice(0, 6)}`;
  const spare = await listingWithStaff(page, name, { spaces: ['K1', 'K2'] });
  const tight = await listingWithStaff(page, `${name} μονό`, { spaces: ['K1'] });
  await publishListing(spare.id);
  await publishListing(tight.id);
  const { context, page: driver } = await ownDriver(browser, 'occ-driver');
  const second = await ownDriver(browser, 'occ-second');
  const stranger = await ownDriver(browser, 'occ-stranger');
  const csp = await trackCspViolations(driver);

  try {
    const probe = await driver.request.get(`/api/v1/parking/${spare.slug}`);
    test.skip(
      !((await probe.json()) as { bookingOpen: boolean }).bookingOpen,
      'Bookings are confirmed without payment locally only',
    );
    const made = await bookedAndUnderWay(driver, spare.slug, athensDay(23), 'K1');

    // A stay under way offers it, saying when and why; a stay not begun would offer nothing.
    await driver.goto(`/en/bookings/${made.id}`);
    const start = driver.getByRole('button', { name: 'Someone is in my space' });
    await expect(start).toBeVisible();
    await expect(start).toHaveAccessibleDescription(
      /any time up to 60 minutes after your stay starts/,
    );
    await expectAccessible(driver);

    // Asks first, saying what will happen, with the focus on the question; "Not now" gives it back.
    await start.click();
    const question = driver.getByText(/We’ll move you to another free space in this parking/);
    await expect(question).toBeFocused();
    await expectAccessible(driver);
    await driver.getByRole('button', { name: 'Not now' }).click();
    await expect(start).toBeFocused();
    await start.click();

    // Nobody else's booking can be reported, and it says nothing of whose it is.
    expect(
      (
        await stranger.page.request.post(`/api/v1/bookings/${made.id}/occupied`, { headers })
      ).status(),
    ).toBe(404);

    await driver.getByRole('button', { name: 'Yes, find me another space' }).click();
    await expect(driver).toHaveURL(new RegExp(`/en/bookings/${made.id}\\?done=occupied`));
    const heading = driver.getByRole('heading', { name: 'You’ve been moved to another space' });
    await expect(heading).toBeFocused();
    await expect(
      driver.getByText('Space K1 was occupied, so we moved you to space K2 in the same parking.', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(driver.getByRole('button', { name: 'Someone is in my space' })).toHaveCount(0);
    await expectAccessible(driver);

    // Said once: the same words on a reload, in Greek on a phone with nothing running off the screen.
    await driver.setViewportSize({ width: 320, height: 800 });
    await driver.goto(`/el/bookings/${made.id}`);
    await expect(driver.getByText(/Η θέση K1 ήταν κατειλημμένη/)).toBeVisible();
    expect(
      await driver.evaluate(() => document.documentElement.scrollWidth - document.body.clientWidth),
    ).toBeLessThanOrEqual(0);
    await expectAccessible(driver);
    await driver.setViewportSize({ width: 1280, height: 800 });
    // Asked again, the API refuses.
    const again = await driver.request.post(`/api/v1/bookings/${made.id}/occupied`, { headers });
    expect(again.status()).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'OCCUPIED_REPORTED' });

    // The owner sees which space was found occupied, and what was done, not the driver's words.
    await page.goto(`/en/owner/bookings?listing=${spare.id}`);
    const card = page.getByRole('listitem').filter({ hasText: made.reference });
    await expect(card.getByText('Space found occupied')).toBeVisible();
    await expect(card.getByText('The driver was moved to another space')).toBeVisible();
    await expectAccessible(page);

    // The question in Greek on a phone, the longest text of the flow: nothing runs off the screen.
    const greek = await bookedAndUnderWay(stranger.page, spare.slug, athensDay(25), 'K1');
    await stranger.page.setViewportSize({ width: 320, height: 800 });
    await stranger.page.goto(`/el/bookings/${greek.id}`);
    await stranger.page.getByRole('button', { name: 'Κάποιος είναι στη θέση μου' }).click();
    await expect(stranger.page.getByText(/Θα σας μεταφέρουμε σε άλλη ελεύθερη θέση/)).toBeFocused();
    expect(
      await stranger.page.evaluate(
        () => document.documentElement.scrollWidth - document.body.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await expectAccessible(stranger.page);

    // A listing with one space has nowhere to move a driver: refunded in full, said as what it was.
    const alone = await bookedAndUnderWay(second.page, tight.slug, athensDay(24), 'K1');
    await second.page.goto(`/en/bookings/${alone.id}`);
    await second.page.getByRole('button', { name: 'Someone is in my space' }).click();
    await second.page.getByRole('button', { name: 'Yes, find me another space' }).click();
    await expect(
      second.page.getByRole('heading', {
        name: 'No space was free: booking cancelled and refunded',
      }),
    ).toBeFocused();
    await expect(second.page.getByRole('heading', { level: 1 })).toHaveText('Cancelled booking');
    await expect(second.page.getByText(/You get the full €\d+\.\d\d back/)).toBeVisible();
    await expect(second.page.getByText(/The owner had to cancel/)).toHaveCount(0);
    await expectAccessible(second.page);
    await page.goto(`/en/owner/bookings?status=cancelled&listing=${tight.id}`);
    const cancelled = page.getByRole('listitem').filter({ hasText: alone.reference });
    await expect(
      cancelled.getByText('No space was free, so the driver was refunded in full'),
    ).toBeVisible();
    await expect(cancelled.getByText('Cancelled by')).toHaveCount(0);

    expect(await csp()).toEqual([]);
  } finally {
    await unpublishListing(spare.id);
    await unpublishListing(tight.id);
    await context.close();
    await second.context.close();
    await stranger.context.close();
  }
});
