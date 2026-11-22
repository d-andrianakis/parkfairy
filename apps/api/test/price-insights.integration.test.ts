import { randomUUID } from 'node:crypto';

import {
  type AreaId,
  EarningsEstimateResponseSchema,
  ESTIMATE_MIN_BOOKINGS,
  ESTIMATE_WINDOW_DAYS,
  OwnerPriceSuggestionSchema,
} from '@parkfairy/contracts';
import { type Database, schema } from '@parkfairy/database';
import { and, eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newBookingReference } from '../src/bookings/booking-reference.js';
import { DB } from '../src/database/database.module.js';
import { PriceInsightsService } from '../src/parking/price-insights.service.js';
import { createTestApp, signUpUser, type TestApp, type TestUser } from './test-app.js';

/*
 * Pricing help (5A.6). The suggestion's nearby figures are read around Rhodes, far from every other
 * suite's point. Area and city figures can meet listings other suites (or the demo data) left, so
 * those run in a transaction that suspends everyone else's listings there and is rolled back.
 */
const RHODES = { latitude: 36.4341, longitude: 28.2176 };
const PREFIX = '000-it-insight-';
const tag = randomUUID().slice(0, 8);
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const THESSALONIKI: AreaId[] = ['thessalonikiCentre', 'ladadika', 'thessalonikiAirport'];

class Rollback extends Error {}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

describe('pricing help (5A.6)', () => {
  let app: TestApp;
  let db: Database;
  let owner: TestUser;
  let stranger: TestUser;
  let driver: TestUser;
  let commissionBps: number;
  let count = 0;
  const drafts: string[] = [];

  /** A live listing (nobody's unless `ownerId`), with one active space made long ago. */
  async function addListing(
    run: Database | Tx,
    options: {
      areaId: AreaId;
      rate: number;
      cap?: number | null;
      at?: { latitude: number; longitude: number };
      ownerId?: string;
      status?: 'published' | 'in_review';
      currency?: string;
      spaceSince?: Date;
    },
  ) {
    const [row] = await run
      .insert(schema.parkingLocations)
      .values({
        slug: `${PREFIX}${tag}-${count++}`,
        name: 'Δοκιμή τιμών',
        address: 'Οδός Δοκιμής 1',
        areaId: options.areaId,
        location: options.at ?? RHODES,
        hourlyRateMinor: options.rate,
        dailyMaxMinor: options.cap ?? null,
        status: options.status ?? 'published',
        ownerId: options.ownerId ?? null,
        currency: options.currency ?? 'EUR',
      })
      .returning({ id: schema.parkingLocations.id });
    const locationId = row?.id ?? '';
    const [space] = await run
      .insert(schema.parkingSpaces)
      .values({
        locationId,
        label: 'A1',
        createdAt: options.spaceSince ?? new Date(Date.now() - 400 * DAY_MS),
      })
      .returning({ id: schema.parkingSpaces.id });
    return { locationId, spaceId: space?.id ?? '' };
  }

  async function addBooking(
    run: Tx,
    place: { locationId: string; spaceId: string },
    startsAt: Date,
    endsAt: Date,
    status: 'confirmed' | 'cancelled' = 'confirmed',
  ) {
    await run.insert(schema.bookings).values({
      reference: newBookingReference(),
      userId: driver.id,
      locationId: place.locationId,
      spaceId: place.spaceId,
      spaceLabel: 'A1',
      listingLocale: 'el',
      startsAt,
      endsAt,
      gapMinutes: 0,
      blockedUntil: endsAt,
      status,
      holdExpiresAt: startsAt,
      totalMinor: 1000,
      currency: 'EUR',
      cancellationPolicy: 'oneHour',
      commissionBps: 1000,
      vehiclePlate: 'IKB1234',
      confirmedAt: startsAt,
      cancelledAt: status === 'cancelled' ? startsAt : null,
      cancelledBy: status === 'cancelled' ? 'driver' : null,
      refundMinor: status === 'cancelled' ? 1000 : null,
    });
  }

  /** Runs `body` against a service bound to a transaction that never commits. */
  async function rolledBack(body: (tx: Tx, insights: PriceInsightsService) => Promise<void>) {
    await expect(
      db.transaction(async (tx) => {
        // Every live listing in Thessaloniki so far (other suites', the demo data's, the HTTP tests'
        // above) steps aside for this transaction only.
        await tx
          .update(schema.parkingLocations)
          .set({ status: 'suspended' })
          .where(
            and(
              inArray(schema.parkingLocations.areaId, THESSALONIKI),
              eq(schema.parkingLocations.status, 'published'),
            ),
          );
        await body(tx, new PriceInsightsService(tx));
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
  }

  const suggestionFor = (user: TestUser | null, id: string) => {
    const call = request(app.getHttpServer()).get(`/v1/owner/listings/${id}/price-suggestion`);
    return user ? call.set('Cookie', user.cookie) : call;
  };

  /** The owner's own listing, a draft with its pin on Rhodes (or nowhere). */
  async function ownDraft(at: typeof RHODES | null = RHODES): Promise<string> {
    const created = await request(app.getHttpServer())
      .post('/v1/owner/listings')
      .set('Cookie', owner.cookie)
      .set('Origin', ORIGIN)
      .expect(201);
    const id = (created.body as { id: string }).id;
    drafts.push(id);
    if (at) {
      await request(app.getHttpServer())
        .patch(`/v1/owner/listings/${id}/location`)
        .set('Cookie', owner.cookie)
        .set('Origin', ORIGIN)
        .send({ areaId: 'thessalonikiAirport', ...at })
        .expect(200);
    }
    return id;
  }

  const removeOurs = () =>
    db.delete(schema.parkingLocations).where(like(schema.parkingLocations.slug, `${PREFIX}%`));

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    await removeOurs();
    [owner, stranger, driver] = await Promise.all([
      signUpUser(app),
      signUpUser(app),
      signUpUser(app),
    ]);
    const [setting] = await db
      .select({ bps: schema.platformSettings.commissionBps })
      .from(schema.platformSettings);
    commissionBps = setting?.bps ?? -1;
  });

  afterAll(async () => {
    // The owner's drafts; bookings were all rolled back.
    if (drafts.length > 0) {
      await db
        .delete(schema.parkingLocations)
        .where(inArray(schema.parkingLocations.id, drafts))
        .catch(() => undefined);
    }
    await removeOurs();
    await app.close();
  });

  describe('GET /owner/listings/:id/price-suggestion', () => {
    it('is the owners’ alone: signed out is 401, someone else’s listing 404', async () => {
      const id = await ownDraft();
      await suggestionFor(null, id).expect(401);
      const other = await suggestionFor(stranger, id).expect(404);
      expect(other.body).toMatchObject({ code: 'LISTING_NOT_FOUND' });
      await suggestionFor(stranger, randomUUID()).expect(404);
      await suggestionFor(owner, 'not-a-uuid').expect(404);
    });

    it('says nothing for a listing that has no place yet', async () => {
      const id = await ownDraft(null);
      const response = await suggestionFor(owner, id).expect(200);
      expect(OwnerPriceSuggestionSchema.parse(response.body)).toEqual({ suggestion: null });
    });

    it('gives the middle prices of live listings within the radius, and never applies them', async () => {
      const id = await ownDraft();
      const near = (offset: number) => ({
        latitude: RHODES.latitude + offset,
        longitude: RHODES.longitude,
      });
      // About 100 m, 200 m, 300 m and 400 m away; then 2 km (out) and one in review (not live).
      await addListing(db, { areaId: 'ladadika', rate: 200, cap: 1500, at: near(0.001) });
      await addListing(db, { areaId: 'ladadika', rate: 300, cap: 2000, at: near(0.002) });
      await addListing(db, { areaId: 'ladadika', rate: 500, at: near(0.003) });
      await addListing(db, { areaId: 'ladadika', rate: 415, cap: 2450, at: near(0.004) });
      await addListing(db, { areaId: 'ladadika', rate: 9_900, cap: 90_000, at: near(0.018) });
      await addListing(db, { areaId: 'ladadika', rate: 9_900, status: 'in_review' });

      const response = await suggestionFor(owner, id).expect(200);
      expect(OwnerPriceSuggestionSchema.parse(response.body)).toEqual({
        suggestion: {
          basis: 'nearby',
          listings: 4,
          // The middle of 200, 300, 415, 500 is 357.5: to 10 cents, 3.60.
          hourlyRate: { amountMinor: 360, currency: 'EUR' },
          // Of 1500, 2000, 2450, to the euro.
          dailyMax: { amountMinor: 2_000, currency: 'EUR' },
        },
      });
      const [row] = await db
        .select({ rate: schema.parkingLocations.hourlyRateMinor })
        .from(schema.parkingLocations)
        .where(inArray(schema.parkingLocations.id, [id]));
      expect(row?.rate).toBeNull();
    });
  });

  describe('suggest (the service)', () => {
    it('leaves the listing itself out, and falls back to its area', () =>
      rolledBack(async (tx, insights) => {
        const far = { latitude: 40.52, longitude: 22.97 };
        const mine = await addListing(tx, { areaId: 'thessalonikiAirport', rate: 100, at: far });
        await addListing(tx, { areaId: 'thessalonikiAirport', rate: 300 });
        await addListing(tx, { areaId: 'thessalonikiAirport', rate: 400 });
        const subject = {
          id: mine.locationId,
          location: far,
          areaId: 'thessalonikiAirport' as const,
          currency: 'EUR',
        };
        // Two others: not enough, nearby or in the area.
        expect(await insights.suggest(subject)).toBeNull();
        await addListing(tx, { areaId: 'thessalonikiAirport', rate: 600, cap: 3000 });
        expect(await insights.suggest(subject)).toEqual({
          basis: 'area',
          listings: 3,
          hourlyRate: { amountMinor: 400, currency: 'EUR' },
          dailyMax: null,
        });
        // In another currency there is no market at all.
        expect(await insights.suggest({ ...subject, currency: 'USD' })).toBeNull();
      }));

    it('needs as many owners as listings: one owner’s three are their own business', () =>
      rolledBack(async (tx, insights) => {
        const [profile] = await tx
          .insert(schema.ownerProfiles)
          .values({ userId: stranger.id })
          .returning({ id: schema.ownerProfiles.id });
        const ownerId = profile?.id;
        for (const rate of [200, 300, 400]) {
          await addListing(tx, { areaId: 'ladadika', rate, ownerId });
        }
        const subject = {
          id: randomUUID(),
          location: null,
          areaId: 'ladadika' as const,
          currency: 'EUR',
        };
        expect(await insights.suggest(subject)).toBeNull();
        // Four listings from two owners: still not three owners.
        await addListing(tx, { areaId: 'ladadika', rate: 500 });
        expect(await insights.suggest(subject)).toBeNull();
        await addListing(tx, { areaId: 'ladadika', rate: 600 });
        expect(await insights.suggest(subject)).toMatchObject({ basis: 'area', listings: 5 });
      }));
  });

  describe('estimate (the service)', () => {
    // Midday UTC, so "the window ends at today's midnight" can't hold by luck of the hour.
    const to = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS);
    const now = to.getTime() + 13 * HOUR_MS;
    const from = new Date(to.getTime() - ESTIMATE_WINDOW_DAYS * DAY_MS);
    const at = (hoursAfterFrom: number) => new Date(from.getTime() + hoursAfterFrom * HOUR_MS);

    /** Three live listings in Ladadika, each with `bookings` stays of `hours` hours on its space. */
    async function ladadika(tx: Tx, bookings: number, hours: number) {
      const places = [];
      for (const rate of [200, 300, 400]) {
        const place = await addListing(tx, { areaId: 'ladadika', rate });
        places.push(place);
        for (let index = 0; index < bookings; index++) {
          const start = 24 * 7 * index + 48;
          await addBooking(tx, place, at(start), at(start + hours));
        }
      }
      return places;
    }

    /** `stays` stays of 45 h on the space of a new listing nobody owns, in Ladadika. */
    async function bookedListing(tx: Tx, rate: number, stays: number, ownerId?: string) {
      const place = await addListing(tx, { areaId: 'ladadika', rate, ownerId });
      for (let index = 0; index < stays; index++) {
        const start = 24 * 7 * index + 48;
        await addBooking(tx, place, at(start), at(start + 45));
      }
      return place;
    }

    it('averages the minutes booked a day per space over the window, with the middle rate', () =>
      rolledBack(async (tx, insights) => {
        // 4 stays of 45 h on each of three spaces: 180 h a space over 90 days, 2 h a day.
        const places = await ladadika(tx, 4, 45);
        // Not counted: a cancelled stay, a listing in Athens, a stay over before the window.
        const [first] = places;
        if (!first) throw new Error('no listing');
        await addBooking(tx, first, at(24 * 60), at(24 * 61), 'cancelled');
        await addBooking(tx, first, at(-48), at(-24));
        const athens = await addListing(tx, { areaId: 'kolonaki', rate: 900 });
        await addBooking(tx, athens, at(1), at(500));

        const answer = await insights.estimate('ladadika', now);
        expect(answer).toEqual({
          windowDays: ESTIMATE_WINDOW_DAYS,
          bookedMinutesPerDay: 120,
          hourlyRate: { amountMinor: 300, currency: 'EUR' },
          commissionBps,
        });
        // Never how many listings: a count that changes is a listing's bookings by difference.
        expect(answer).not.toHaveProperty('listings');
      }));

    it('counts only the part of a stay inside the window, and a space only since it was made', () =>
      rolledBack(async (tx, insights) => {
        const places = await ladadika(tx, 4, 45);
        const [first] = places;
        if (!first) throw new Error('no listing');
        // 30 h before the window and 30 h inside it: 30 h more on one space.
        await addBooking(tx, first, at(-30), at(30));
        // A fourth listing whose space exists for the last 45 days only, booked 4 × 45 h.
        const young = await addListing(tx, {
          areaId: 'ladadika',
          rate: 500,
          spaceSince: new Date(to.getTime() - 45 * DAY_MS),
        });
        for (const day of [50, 57, 64, 71]) {
          await addBooking(tx, young, at(24 * day), at(24 * day + 45));
        }
        // (540 + 30 + 180) h over 3 × 90 + 45 space-days: 750 × 60 / 315 = 142.9 minutes, said as
        // 150 (to the half hour). Counted from day 0 for the young space, it would be 125: 120.
        expect(await insights.estimate('ladadika', now)).toMatchObject({
          bookedMinutesPerDay: 150,
          hourlyRate: { amountMinor: 350, currency: 'EUR' },
        });
      }));

    it('says nothing when one owner holds most of the booked time', () =>
      rolledBack(async (tx, insights) => {
        // 8 stays at one garage, 1 at each of two others: 80% of the time is the first's.
        await bookedListing(tx, 200, 8);
        const second = await bookedListing(tx, 300, 1);
        const third = await bookedListing(tx, 400, 1);
        expect(await insights.estimate('ladadika', now)).toBeNull();
        // Three more stays at each of the others: half is the first's, which is allowed.
        for (const place of [second, third]) {
          for (const week of [3, 5, 7]) {
            await addBooking(tx, place, at(24 * 7 * week + 48), at(24 * 7 * week + 93));
          }
        }
        const fresh = new PriceInsightsService(tx);
        expect(await fresh.estimate('ladadika', now)).not.toBeNull();
      }));

    it('counts an owner’s listings as one, and needs three owners with bookings', () =>
      rolledBack(async (tx, insights) => {
        const [profile] = await tx
          .insert(schema.ownerProfiles)
          .values({ userId: stranger.id })
          .returning({ id: schema.ownerProfiles.id });
        // Two owners with bookings (one of them with two listings), and two listings never booked.
        await bookedListing(tx, 200, 3, profile?.id);
        await bookedListing(tx, 250, 3, profile?.id);
        await bookedListing(tx, 300, 6);
        await addListing(tx, { areaId: 'ladadika', rate: 400 });
        await addListing(tx, { areaId: 'ladadika', rate: 500 });
        expect(await insights.estimate('ladadika', now)).toBeNull();
        // A third owner's stays make three.
        await bookedListing(tx, 350, 4);
        const fresh = new PriceInsightsService(tx);
        expect(await fresh.estimate('ladadika', now)).not.toBeNull();
      }));

    it('never borrows another area’s figures, and keeps an answer until the next midnight', () =>
      rolledBack(async (tx, insights) => {
        await ladadika(tx, 4, 45);
        // The airport has no listings of its own: nothing, though Ladadika (same city) has plenty.
        expect(await insights.estimate('thessalonikiAirport', now)).toBeNull();
        expect(await insights.estimate('ladadika', now)).not.toBeNull();

        // Kept for the rest of the day, whatever changes; asked again once the window moves.
        for (const rate of [200, 300, 400]) {
          const place = await addListing(tx, { areaId: 'thessalonikiAirport', rate });
          for (const week of [1, 2, 3, 4]) {
            await addBooking(tx, place, at(24 * 7 * week), at(24 * 7 * week + 6));
          }
        }
        const endOfDay = (Math.floor(now / DAY_MS) + 1) * DAY_MS - 1;
        expect(await insights.estimate('thessalonikiAirport', endOfDay)).toBeNull();
        expect(await insights.estimate('thessalonikiAirport', endOfDay + 1)).not.toBeNull();
      }));

    it('ends at today’s midnight: a stay starting today is not counted, one across it is clipped', () =>
      rolledBack(async (tx, insights) => {
        const places = await ladadika(tx, 4, 45);
        const [first, second] = places;
        if (!first || !second) throw new Error('no listing');
        // 90 h across midnight: 45 h before it count, which makes 225 h on that space.
        await addBooking(
          tx,
          first,
          new Date(to.getTime() - 45 * HOUR_MS),
          new Date(to.getTime() + 45 * HOUR_MS),
        );
        // Today's stays are left out, however long.
        await addBooking(
          tx,
          second,
          new Date(to.getTime() + HOUR_MS),
          new Date(to.getTime() + 300 * HOUR_MS),
        );
        // (540 + 45) h over 270 space-days: 130 min, said as 120. Today's 299 h would make 196: 210.
        // Unclipped, the 90 h stay would make 140: 150.
        expect(await insights.estimate('ladadika', now)).toMatchObject({
          bookedMinutesPerDay: 120,
        });
      }));

    it('speaks from exactly the minimum of stays, and not one fewer', () =>
      rolledBack(async (tx, insights) => {
        // 4 + 3 + 3 stays: exactly ESTIMATE_MIN_BOOKINGS.
        expect(ESTIMATE_MIN_BOOKINGS).toBe(10);
        await bookedListing(tx, 200, 4);
        await bookedListing(tx, 300, 3);
        const third = await bookedListing(tx, 400, 2);
        // Nine confirmed and one cancelled: not enough.
        await addBooking(tx, third, at(24 * 80), at(24 * 80 + 2), 'cancelled');
        expect(await insights.estimate('ladadika', now)).toBeNull();
        await addBooking(tx, third, at(24 * 70), at(24 * 70 + 45));
        const fresh = new PriceInsightsService(tx);
        expect(await fresh.estimate('ladadika', now)).not.toBeNull();
      }));

    it('needs enough stays as well as enough listings', () =>
      rolledBack(async (tx, insights) => {
        const places = await ladadika(tx, 3, 10);
        expect(places.length * 3).toBeLessThan(ESTIMATE_MIN_BOOKINGS);
        expect(await insights.estimate('ladadika', now)).toBeNull();
      }));
  });

  describe('GET /parking/earnings-estimate', () => {
    it('is public, and answers in the contract’s shape', async () => {
      const response = await request(app.getHttpServer())
        .get('/v1/parking/earnings-estimate')
        .query({ area: 'ladadika' })
        .expect(200);
      expect(() => EarningsEstimateResponseSchema.parse(response.body)).not.toThrow();
    });

    it('refuses an unknown area', async () => {
      await request(app.getHttpServer())
        .get('/v1/parking/earnings-estimate')
        .query({ area: 'atlantis' })
        .expect(400);
      await request(app.getHttpServer()).get('/v1/parking/earnings-estimate').expect(400);
    });
  });
});
