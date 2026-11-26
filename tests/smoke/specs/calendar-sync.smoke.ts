import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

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

// Feature: calendar sync (5A.7). An owner makes a space unavailable for a while, shares the space's
// calendar by a private address, and brings another site's calendar in. Drivers can't book a space
// while it is unavailable. The rules (bookings in the way, the gap, limits, who may, what a feed holds,
// the worker's fetch and its SSRF guard) are the API's and the worker's tests; here is the path through
// the page, in both languages, and what a calendar app reads.

test.use(ownVisitor);

const headers = { origin: WEB_URL };

test('an owner blocks a space, shares its calendar and brings another in; drivers can’t book it then', async ({
  browser,
  page,
  playwright,
}) => {
  test.skip(!EMAIL_OUTBOX, 'New accounts need their confirmation emails');
  test.skip(!HAS_DATABASE, 'Putting a listing live is done by hand');
  test.setTimeout(360_000);

  await registerAndSignIn(page, uniqueEmail('cal-owner'), 'Owner Calendar');
  const name = `Γκαράζ ημερολογίου ${randomUUID().slice(0, 6)}`;
  const listing = await listingWithStaff(page, name, { spaces: ['K1', 'K2'] });
  await publishListing(listing.id);
  const { context, page: driver } = await ownDriver(browser, 'cal-driver');
  const csp = await trackCspViolations(page);

  try {
    // From the dashboard, by its name.
    await page.goto('/en/owner');
    await page.getByRole('link', { name: new RegExp(`Space calendars for “${name}”`) }).click();
    await expect(page).toHaveURL(new RegExp(`/en/owner/listings/${listing.id}/calendar-sync`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Space calendars');
    await expect(page.getByRole('heading', { level: 2 })).toHaveText('Space K1');
    await expect(
      page.getByText(/Times are in the listing’s time zone: .+ \(Europe\/Athens\)\./),
    ).toBeVisible();
    await expectAccessible(page);

    // Another space by the picker: a plain form, so the space is in the address.
    await page.getByLabel('Space', { exact: true }).selectOption({ label: 'K2' });
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(page.getByRole('heading', { level: 2 })).toHaveText('Space K2');
    await page.getByLabel('Space', { exact: true }).selectOption({ label: 'K1' });
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(page.getByRole('heading', { level: 2 })).toHaveText('Space K1');

    // Make K1 unavailable on a day ahead, 10:00 to 12:00.
    const day = athensDay(20);
    await page.getByLabel('From (day)').fill(day);
    await page.getByLabel('From (time)').selectOption('10:00');
    await page.getByLabel('Until (day)').fill(day);
    await page.getByLabel('Until (time)').selectOption('12:00');
    await page.getByLabel(/Your note/).fill('Painting the lines');
    await page.getByRole('button', { name: 'Make unavailable' }).click();
    await expect(page.getByText('Saved: the space can’t be booked then.')).toBeVisible();
    const blocks = page.getByRole('region', { name: 'When this space isn’t available' });
    await expect(blocks.getByText('Painting the lines')).toBeVisible();
    await expect(blocks.getByText('Set here')).toBeVisible();

    // The same time again is refused, said at the form.
    await page.getByRole('button', { name: 'Make unavailable' }).click();
    await expect(page.getByText('Part of that time is already set as unavailable.')).toBeVisible();
    await expectAccessible(page);

    // A driver can't hold K1 then, but can hold K2 (the gap after a stay is the API tests').
    const detail = (await (await driver.request.get(`/api/v1/parking/${listing.slug}`)).json()) as {
      bookingOpen: boolean;
      spaces: { id: string; label: string }[];
    };
    const spaceId = (label: string) => detail.spaces.find((one) => one.label === label)?.id;
    test.skip(!detail.bookingOpen, 'Bookings are confirmed without payment locally only');
    {
      const stay = { start: athensInstant(day, '09:00'), end: athensInstant(day, '11:00') };
      const taken = await driver.request.post('/api/v1/bookings', {
        headers,
        data: { listing: listing.slug, spaceId: spaceId('K1'), ...stay },
      });
      expect(taken.status()).toBe(409);
      expect(await taken.json()).toMatchObject({ code: 'SPACE_TAKEN' });
      const free = await driver.request.post('/api/v1/bookings', {
        headers,
        data: { listing: listing.slug, spaceId: spaceId('K2'), ...stay },
      });
      expect(free.status()).toBe(201);
    }

    // Nobody else's listing: the page and the writes say nothing of it.
    expect(
      (await driver.request.get(`/api/v1/owner/listings/${listing.id}/calendar-sync`)).status(),
    ).toBe(404);
    expect(
      (
        await driver.request.post(
          `/api/v1/owner/listings/${listing.id}/calendar-sync/spaces/${spaceId('K1')}/feed`,
          { headers, data: { locale: 'en' } },
        )
      ).status(),
    ).toBe(404);

    // Share K1's calendar: the address once, focused, read by a calendar app with no session.
    await page.getByRole('button', { name: 'Make the address' }).click();
    const address = page.getByLabel('This space’s calendar address');
    await expect(address).toBeFocused();
    await expect(page.getByText(/it is shown only this once/)).toBeVisible();
    const url = await address.inputValue();
    expect(url).toMatch(/\/api\/v1\/calendar\/feeds\/[A-Za-z0-9_-]{43}\.ics$/);
    // As a calendar service reads it: a context of its own, with no session.
    const calendarApp = await playwright.request.newContext();
    const feed = await calendarApp.get(url);
    expect(feed.status()).toBe(200);
    expect(feed.headers()['content-type']).toMatch(/^text\/calendar/);
    const ics = (await feed.text()).replace(/\r\n /g, '');
    expect(ics).toContain('SUMMARY:Not available');
    expect(ics).toContain('space K1');
    expect(ics).not.toContain('Painting the lines');
    await expectAccessible(page);
    // The read is noted: the page says when, once it is loaded again.
    await page.reload();
    await expect(page.getByText(/Last read on /)).toBeVisible();

    // A new address stops the old one.
    await page.getByRole('button', { name: 'Make a new address' }).click();
    await expect.poll(async () => address.inputValue()).not.toBe(url);
    expect((await calendarApp.get(url)).status()).toBe(404);

    // Bring another site's calendar in: only its host is shown. (A name that never resolves, so
    // the worker, if running, only ever records that it couldn't reach it.)
    const secret = randomUUID();
    await page
      .getByLabel('The other site’s calendar address')
      .fill(`webcal://calendar.smoke.invalid/ical/${secret}.ics`);
    await page.getByRole('button', { name: 'Bring it in' }).click();
    await expect(page.getByText('Added. It will be checked within a minute.')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Calendar from calendar.smoke.invalid' }),
    ).toBeVisible();
    expect(await page.content()).not.toContain(secret);

    // An address we never fetch is refused at the field.
    await page.getByLabel('The other site’s calendar address').fill('http://192.168.1.1/cal.ics');
    await page.getByRole('button', { name: 'Bring it in' }).click();
    await expect(page.getByLabel('The other site’s calendar address')).toBeFocused();
    await expect(
      page.getByText(/Enter the calendar’s https:\/\/ or webcal:\/\/ address/),
    ).toBeVisible();

    // Removing the block comes back saying so, with the focus on the notice.
    await page.goto(`/en/owner/listings/${listing.id}/calendar-sync`);
    await page
      .getByRole('button', { name: /^Remove / })
      .first()
      .click();
    const notice = page.getByRole('heading', { name: 'The unavailable time was removed' });
    await expect(notice).toBeFocused();
    await expect(page.getByText('Painting the lines')).toHaveCount(0);
    // A client navigation: the new page's title arrives with its metadata, after the content.
    await expect(page).toHaveTitle(new RegExp(`^Space calendars: ${name}`));
    await expectAccessible(page);

    // In Greek on a phone: nothing runs off the screen, and the page is still clean.
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/el/owner/listings/${listing.id}/calendar-sync`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ημερολόγια θέσεων');
    await expect(
      page.getByRole('heading', { name: 'Ημερολόγιο του calendar.smoke.invalid' }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.body.clientWidth),
    ).toBeLessThanOrEqual(0);
    await expectAccessible(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Stopping sharing ends the address.
    await page.goto(`/en/owner/listings/${listing.id}/calendar-sync`);
    const current = await page.request.post(
      `/api/v1/owner/listings/${listing.id}/calendar-sync/spaces/${spaceId('K1')}/feed`,
      { headers, data: { locale: 'en' } },
    );
    const { url: latest } = (await current.json()) as { url: string };
    await page.reload();
    await page.getByRole('button', { name: 'Stop sharing' }).click();
    await expect(page.getByText('Sharing stopped. The address no longer works.')).toBeVisible();
    expect((await calendarApp.get(latest)).status()).toBe(404);
    await calendarApp.dispose();

    expect(await csp()).toEqual([]);
  } finally {
    await unpublishListing(listing.id);
    await context.close();
  }
});
