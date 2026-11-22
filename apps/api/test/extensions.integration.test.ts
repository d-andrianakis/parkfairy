import { randomUUID } from 'node:crypto';

import {
  BookingExtensionSchema,
  BookingSchema,
  EXTENSION_MINUTES,
  OwnerBookingListSchema,
} from '@parkfairy/contracts';
import {
  type Database,
  enqueueBookingReminders,
  expireLapsedHolds,
  reminderStillDue,
  schema,
} from '@parkfairy/database';
import { and, eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newBookingReference } from '../src/bookings/booking-reference.js';
import { DB } from '../src/database/database.module.js';
import { createTestApp, signUpUser, type TestApp, type TestUser } from './test-app.js';

// Extending a stay under way (5A.5): a booking that carries on from its parent, and the parent's gap.
const HERE = { latitude: 35.53, longitude: 24.04 };
const PREFIX = 'it-extend-';
const tag = randomUUID().slice(0, 8);
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const WEEK = [1, 2, 3, 4, 5, 6, 7];

interface Scene {
  id: string;
  space: Record<string, string>;
}

describe('extending a stay under way (5A.5)', () => {
  let app: TestApp;
  let db: Database;
  let owner: TestUser;
  let ownerProfileId: string;
  const users: TestUser[] = [];
  const visitors = new Map<string, string>();

  const api = (user: TestUser | null, method: 'get' | 'post', path: string) => {
    const call = request(app.getHttpServer())[method](`/v1${path}`);
    if (method !== 'get') call.set('Origin', ORIGIN);
    if (!user) return call;
    let address = visitors.get(user.id);
    if (!address) {
      address = `198.66.${Math.floor(visitors.size / 250)}.${(visitors.size % 250) + 1}`;
      visitors.set(user.id, address);
    }
    return call.set('Cookie', user.cookie).set('X-Forwarded-For', address);
  };
  const options = (user: TestUser | null, id: string) =>
    api(user, 'get', `/bookings/${id}/extension`);
  const extend = (user: TestUser | null, id: string, minutes: unknown) =>
    api(user, 'post', `/bookings/${id}/extension`).send({ minutes });
  const confirm = (user: TestUser, id: string) =>
    api(user, 'post', `/bookings/${id}/confirm`).send({ vehiclePlate: 'IKB1234' });
  async function driver(): Promise<TestUser> {
    const user = await signUpUser(app);
    users.push(user);
    return user;
  }

  async function scene(
    labels: string[],
    options: { hours?: [number, number]; gap?: 0 | 30 | 60 } = {},
  ): Promise<Scene> {
    const [listing] = await db
      .insert(schema.parkingLocations)
      .values({
        ownerId: ownerProfileId,
        slug: `${PREFIX}${tag}-${randomUUID().slice(0, 8)}`,
        name: 'Γκαράζ επέκτασης',
        address: 'Οδός Δοκιμής 8, Χανιά',
        areaId: 'syntagma',
        location: HERE,
        hourlyRateMinor: 200,
        bookingGapMinutes: options.gap ?? 30,
        cancellationPolicy: 'oneDay',
        status: 'published',
      })
      .returning({ id: schema.parkingLocations.id });
    const id = listing?.id ?? '';
    await db
      .insert(schema.listingOwners)
      .values({ locationId: id, ownerId: ownerProfileId, role: 'primary', shareBps: 10_000 });
    const spaces = await db
      .insert(schema.parkingSpaces)
      .values(labels.map((label) => ({ locationId: id, label })))
      .returning({ id: schema.parkingSpaces.id, label: schema.parkingSpaces.label });
    const [opens, closes] = options.hours ?? [0, 1440];
    await db.insert(schema.parkingOpeningHours).values(
      WEEK.map((weekday) => ({
        locationId: id,
        weekday,
        opensMinute: opens,
        closesMinute: closes,
      })),
    );
    return { id, space: Object.fromEntries(spaces.map((s) => [s.label, s.id])) };
  }

  /** A confirmed booking that began 30 minutes ago and ends in an hour, with the listing's 30-minute gap. */
  async function parentOf(
    user: TestUser,
    where: Scene,
    label: string,
    extra: Partial<typeof schema.bookings.$inferInsert> = {},
  ) {
    const startsAt = new Date(Date.now() - 30 * MINUTE_MS);
    const endsAt = new Date(Date.now() + 60 * MINUTE_MS);
    return stay(user, where, label, { startsAt, endsAt, ...extra });
  }
  async function stay(
    user: TestUser,
    where: Scene,
    label: string,
    extra: Partial<typeof schema.bookings.$inferInsert> & { startsAt: Date; endsAt: Date },
  ) {
    const gapMinutes = extra.gapMinutes ?? 30;
    const [row] = await db
      .insert(schema.bookings)
      .values({
        reference: newBookingReference(),
        userId: user.id,
        locationId: where.id,
        spaceId: where.space[label] ?? null,
        spaceLabel: label,
        listingName: 'Γκαράζ επέκτασης',
        listingAddress: 'Οδός Δοκιμής 8, Χανιά',
        listingLocale: 'el',
        gapMinutes,
        blockedUntil: new Date(extra.endsAt.getTime() + gapMinutes * MINUTE_MS),
        status: 'confirmed',
        holdExpiresAt: new Date(Date.now() + 600_000),
        totalMinor: 700,
        currency: 'EUR',
        cancellationPolicy: 'oneDay',
        vehiclePlate: 'IKB1234',
        confirmedAt: new Date(extra.startsAt.getTime() - 24 * HOUR_MS),
        commissionBps: 1000,
        ...extra,
      })
      .returning();
    if (!row) throw new Error('No booking');
    return row;
  }
  const row = async (id: string) => {
    const [found] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, id));
    if (!found) throw new Error('No booking');
    return found;
  };
  const carriedOnBy = async (id: string) =>
    db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.continuesBookingId, id))
      .orderBy(schema.bookings.createdAt);

  async function removeOurs() {
    const ours = await db
      .select({ id: schema.parkingLocations.id })
      .from(schema.parkingLocations)
      .where(like(schema.parkingLocations.slug, `${PREFIX}%`));
    const ids = ours.map((found) => found.id);
    if (ids.length === 0) return;
    const bookingIds = (
      await db
        .select({ id: schema.bookings.id })
        .from(schema.bookings)
        .where(inArray(schema.bookings.locationId, ids))
    ).map((found) => found.id);
    if (bookingIds.length > 0) {
      await db
        .delete(schema.bookingPayees)
        .where(inArray(schema.bookingPayees.bookingId, bookingIds));
      await db
        .delete(schema.ledgerEntries)
        .where(inArray(schema.ledgerEntries.bookingId, bookingIds));
      // A chain goes in one statement: the link is checked when it ends.
      await db.delete(schema.bookings).where(inArray(schema.bookings.id, bookingIds));
    }
    await db.delete(schema.parkingLocations).where(inArray(schema.parkingLocations.id, ids));
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    await removeOurs();
    owner = await signUpUser(app);
    users.push(owner);
    const [profile] = await db
      .insert(schema.ownerProfiles)
      .values({ userId: owner.id })
      .returning({ id: schema.ownerProfiles.id });
    ownerProfileId = profile?.id ?? '';
  });

  afterAll(async () => {
    await removeOurs();
    await db.delete(schema.emailOutbox).where(
      inArray(
        schema.emailOutbox.userId,
        users.map((user) => user.id),
      ),
    );
    await app.close();
  });

  describe('who and when', () => {
    it('needs an account', async () => {
      await options(null, randomUUID()).expect(401);
      await extend(null, randomUUID(), 60).expect(401);
    });

    it("is a 404 for anyone else's booking, the listing's owner included, and changes nothing", async () => {
      const [mine, other] = [await driver(), await driver()];
      const here = await scene(['A1']);
      const made = await parentOf(mine, here, 'A1');
      for (const id of [made.id, randomUUID(), 'not-a-uuid']) {
        for (const call of [() => options(other, id), () => extend(other, id, 60)]) {
          expect((await call().expect(404)).body).toMatchObject({ code: 'BOOKING_NOT_FOUND' });
        }
      }
      await extend(owner, made.id, 60).expect(404);
      expect(await carriedOnBy(made.id)).toEqual([]);
      expect(await row(made.id)).toMatchObject({ gapWaived: false });
    });

    it('is only for a confirmed stay that is under way', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1', 'C1', 'D1', 'E1']);
      const day = (hours: number) => ({
        startsAt: new Date(Date.now() + hours * HOUR_MS),
        endsAt: new Date(Date.now() + (hours + 2) * HOUR_MS),
      });
      const cases = {
        coming: await stay(user, here, 'A1', day(5)),
        over: await stay(user, here, 'B1', day(-3)),
        cancelled: await stay(user, here, 'C1', {
          ...day(-1),
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: 'driver',
          refundMinor: 700,
        }),
        held: await stay(user, here, 'D1', {
          ...day(-1),
          status: 'held',
          vehiclePlate: null,
          confirmedAt: null,
        }),
      };
      for (const made of Object.values(cases)) {
        expect((await options(user, made.id).expect(409)).body).toMatchObject({
          code: 'EXTENSION_NOT_ALLOWED',
        });
        expect((await extend(user, made.id, 60).expect(409)).body).toMatchObject({
          code: 'EXTENSION_NOT_ALLOWED',
        });
      }
    });

    it('takes only the options offered, and never a booking to carry on from', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      for (const minutes of [0, 15, 45, 300, -60, '60', null]) {
        expect((await extend(user, made.id, minutes).expect(400)).body).toMatchObject({
          statusCode: 400,
        });
      }
      // The parent is the booking in the path, found from the session: a body can't name another.
      await api(user, 'post', `/bookings/${made.id}/extension`)
        .send({ minutes: 60, continuesBookingId: randomUUID() })
        .expect(400);
      expect(await carriedOnBy(made.id)).toEqual([]);
    });
  });

  describe('the options', () => {
    it('prices each as a stay of its own from where the stay ends', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const found = BookingExtensionSchema.parse((await options(user, made.id).expect(200)).body);
      expect(found.start).toBe(made.endsAt.toISOString());
      expect(found.options.map((option) => option.minutes)).toEqual([...EXTENSION_MINUTES]);
      // €2.00 an hour, pro rata by the half hour.
      expect(found.options.map((option) => option.total.amountMinor)).toEqual([100, 200, 400, 800]);
      expect(found.options.map((option) => option.unavailable)).toEqual([null, null, null, null]);
      expect(found.options[1]?.end).toBe(new Date(made.endsAt.getTime() + HOUR_MS).toISOString());
    });

    it('says which are taken by the stay that follows, the owner’s gap counted', async () => {
      const [user, next] = [await driver(), await driver()];
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      // Starts 90 minutes after this one ends; the gap is 30, so an hour's extension fits to the minute.
      await stay(next, here, 'A1', {
        startsAt: new Date(made.endsAt.getTime() + 90 * MINUTE_MS),
        endsAt: new Date(made.endsAt.getTime() + 4 * HOUR_MS),
      });
      const found = BookingExtensionSchema.parse((await options(user, made.id).expect(200)).body);
      expect(found.options.map((option) => option.unavailable)).toEqual([
        null,
        null,
        'taken',
        'taken',
      ]);
    });

    it('says which are past the parking’s closing time', async ({ skip }) => {
      const user = await driver();
      const closes = new Date(Date.now() + 60 * MINUTE_MS + HOUR_MS);
      // Open until the hour after the stay ends, whatever the time of day (Athens' wall clock).
      const minute = Number(
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Athens',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })
          .formatToParts(closes)
          .reduce(
            (sum, part) =>
              sum +
              (part.type === 'hour'
                ? Number(part.value) * 60
                : part.type === 'minute'
                  ? Number(part.value)
                  : 0),
            0,
          ),
      );
      // Too near midnight to make a clean test: the day's hours wrap, which `bookings` tests cover.
      // Too near midnight for one day's hours to close after the stay: said in the report, not passed.
      if (minute < 180 || minute > 1260) skip();
      const here = await scene(['A1'], { hours: [0, Math.ceil(minute / 30) * 30] });
      const made = await parentOf(user, here, 'A1');
      const found = BookingExtensionSchema.parse((await options(user, made.id).expect(200)).body);
      expect(found.options[0]?.unavailable).toBeNull();
      expect(found.options.at(-1)?.unavailable).toBe('closed');
    });
  });

  describe('starting an extension', () => {
    it('holds the extra time from where the stay ends, on the same space, for the same car and price rules', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const [car] = await db
        .insert(schema.savedVehicles)
        .values({ userId: user.id, plate: 'IKB1234' })
        .returning({ id: schema.savedVehicles.id });
      const made = await parentOf(user, here, 'A1', { vehicleId: car?.id ?? null });
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      expect(held).toMatchObject({
        status: 'held',
        spaceLabel: 'A1',
        start: made.endsAt.toISOString(),
        end: new Date(made.endsAt.getTime() + HOUR_MS).toISOString(),
        total: { amountMinor: 200 },
        vehicleId: car?.id,
        cancellationPolicy: 'oneDay',
        continues: { id: made.id, reference: made.reference, vehiclePlate: 'IKB1234' },
      });
      expect(await row(held.id)).toMatchObject({
        continuesBookingId: made.id,
        spaceId: here.space['A1'],
        vehiclePlate: null,
        listingName: 'Γκαράζ επέκτασης',
        gapMinutes: 30,
      });
    });

    it('waives the stay’s own gap while the extension stands, so the gap comes once, after the last piece', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      expect(await row(made.id)).toMatchObject({ gapWaived: false });
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      const parent = await row(made.id);
      expect(parent).toMatchObject({ gapWaived: true });
      expect(parent.blockedUntil.toISOString()).toBe(made.endsAt.toISOString());
      // The extension's own gap is the one that counts.
      const piece = await row(held.id);
      expect(piece.blockedUntil.getTime() - piece.endsAt.getTime()).toBe(30 * MINUTE_MS);
    });

    it('is booked like any hold: confirmed with the car, then the stay says it is extended', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      const confirmed = BookingSchema.parse((await confirm(user, held.id).expect(200)).body);
      expect(confirmed).toMatchObject({ status: 'confirmed', vehiclePlate: 'IKB1234' });
      const parent = BookingSchema.parse(
        (await api(user, 'get', `/bookings/${made.id}`).expect(200)).body,
      );
      expect(parent).toMatchObject({
        canExtend: false,
        extension: { id: held.id, reference: held.reference, status: 'confirmed' },
      });
      // The extension stands, so there is nothing to extend from here: the extension is the page.
      expect((await options(user, made.id).expect(409)).body).toMatchObject({
        code: 'EXTENSION_EXISTS',
      });
    });

    it('refuses a second extension of a stay that has one confirmed', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      await confirm(user, held.id).expect(200);
      expect((await extend(user, made.id, 30).expect(409)).body).toMatchObject({
        code: 'EXTENSION_EXISTS',
      });
      expect(await carriedOnBy(made.id)).toHaveLength(1);
    });

    it('lets the driver choose again: the earlier hold goes, and the gap stays waived for the new one', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const first = BookingSchema.parse((await extend(user, made.id, 30).expect(201)).body);
      const second = BookingSchema.parse((await extend(user, made.id, 120).expect(201)).body);
      expect(second.id).not.toBe(first.id);
      expect((await row(first.id)).status).toBe('released');
      expect((await row(second.id)).status).toBe('held');
      expect(await row(made.id)).toMatchObject({ gapWaived: true });
    });

    it('takes one live extension when two presses come at once', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const answers = await Promise.all([extend(user, made.id, 60), extend(user, made.id, 60)]);
      expect(answers.map((answer) => answer.status).every((status) => status === 201)).toBe(true);
      const live = (await carriedOnBy(made.id)).filter((piece) => piece.status === 'held');
      expect(live).toHaveLength(1);
      expect(await row(made.id)).toMatchObject({ gapWaived: true });
    });

    it('is SPACE_TAKEN when another stay follows too closely, and changes nothing', async () => {
      const [user, next] = [await driver(), await driver()];
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      await stay(next, here, 'A1', {
        startsAt: new Date(made.endsAt.getTime() + 90 * MINUTE_MS),
        endsAt: new Date(made.endsAt.getTime() + 4 * HOUR_MS),
      });
      expect((await extend(user, made.id, 120).expect(409)).body).toMatchObject({
        code: 'SPACE_TAKEN',
      });
      expect(await carriedOnBy(made.id)).toEqual([]);
      // The failed insert rolled back with its waiver: the parent still holds its gap.
      const parent = await row(made.id);
      expect(parent).toMatchObject({ gapWaived: false });
      expect(parent.blockedUntil.getTime() - parent.endsAt.getTime()).toBe(30 * MINUTE_MS);
      // What fits still works.
      await extend(user, made.id, 60).expect(201);
    });

    it('is LISTING_CLOSED past the closing time', async ({ skip }) => {
      const user = await driver();
      const closes = new Date(Date.now() + 60 * MINUTE_MS);
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Athens',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(closes);
      const minute =
        Number(parts.find((p) => p.type === 'hour')?.value) * 60 +
        Number(parts.find((p) => p.type === 'minute')?.value);
      if (minute < 120 || minute > 1320) skip();
      const here = await scene(['A1'], { hours: [0, Math.ceil(minute / 30) * 30] });
      const made = await parentOf(user, here, 'A1');
      expect((await extend(user, made.id, 60).expect(409)).body).toMatchObject({
        code: 'LISTING_CLOSED',
      });
    });
  });

  describe('giving the gap back', () => {
    const gapBack = async (id: string) => {
      const parent = await row(id);
      expect(parent.gapWaived).toBe(false);
      expect(parent.blockedUntil.getTime() - parent.endsAt.getTime()).toBe(30 * MINUTE_MS);
    };

    it('does when the hold is let go', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      await api(user, 'post', `/bookings/${held.id}/cancel`).expect(200);
      expect((await row(held.id)).status).toBe('released');
      await gapBack(made.id);
    });

    it('does when the hold runs out and the sweep expires it', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      await db
        .update(schema.bookings)
        .set({ holdExpiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.bookings.id, held.id));
      expect(await expireLapsedHolds(db, new Date())).toBeGreaterThanOrEqual(1);
      expect((await row(held.id)).status).toBe('expired');
      await gapBack(made.id);
    });

    it('does when a confirmed extension is cancelled before it begins', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      await confirm(user, held.id).expect(200);
      expect(await row(made.id)).toMatchObject({ gapWaived: true });
      await api(user, 'post', `/bookings/${held.id}/cancel`).expect(200);
      expect((await row(held.id)).status).toBe('cancelled');
      await gapBack(made.id);
      // And the stay can be extended again.
      await extend(user, made.id, 30).expect(201);
    });

    it('is the owner’s cancel too, whoever ends it', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      await confirm(user, held.id).expect(200);
      await api(owner, 'post', `/owner/listings/${here.id}/bookings/${held.id}/cancel`).expect(204);
      await gapBack(made.id);
    });

    it('is waived again if the extension is made live again, and given back each time it lets go', async () => {
      const [user, next] = [await driver(), await driver()];
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      // While the parent's gap is waived, a stay may start where it ended, once the extension lets go:
      // put one there (not live yet) and let the hold go.
      await db
        .update(schema.bookings)
        .set({ status: 'released' })
        .where(eq(schema.bookings.id, held.id));
      expect(await row(made.id)).toMatchObject({ gapWaived: false });
      await db
        .update(schema.bookings)
        .set({ status: 'held', holdExpiresAt: new Date(Date.now() + 600_000) })
        .where(eq(schema.bookings.id, held.id));
      expect(await row(made.id)).toMatchObject({ gapWaived: true });
      await stay(next, here, 'A1', {
        startsAt: new Date(made.endsAt.getTime() + 3 * HOUR_MS),
        endsAt: new Date(made.endsAt.getTime() + 4 * HOUR_MS),
      });
      // Nothing conflicts here, so the gap returns; the conflicting case is below.
      await db
        .update(schema.bookings)
        .set({ status: 'released' })
        .where(eq(schema.bookings.id, held.id));
      await gapBack(made.id);
    });
  });

  describe('chains, the database and the edges', () => {
    it('answers a stranger the same 404 whether or not the stay has an extension', async () => {
      const [user, stranger] = [await driver(), await driver()];
      const here = await scene(['A1', 'B1']);
      const plain = await parentOf(user, here, 'A1');
      const extended = await parentOf(user, here, 'B1');
      await extend(user, extended.id, 60).expect(201);
      for (const id of [plain.id, extended.id]) {
        const read = await options(stranger, id).expect(404);
        const start = await extend(stranger, id, 30).expect(404);
        expect(read.body).toEqual(start.body);
        expect(read.body).toEqual({
          statusCode: 404,
          error: 'Not Found',
          message: 'Not Found',
          code: 'BOOKING_NOT_FOUND',
        });
      }
    });

    it('extends an extension once it is under way, waiving its gap and leaving the first alone', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const first = await stay(user, here, 'A1', {
        startsAt: new Date(Date.now() - 3 * HOUR_MS),
        endsAt: new Date(Date.now() - 30 * MINUTE_MS),
      });
      // The first extension, confirmed and under way now.
      const second = await stay(user, here, 'A1', {
        startsAt: first.endsAt,
        endsAt: new Date(Date.now() + 30 * MINUTE_MS),
        continuesBookingId: first.id,
      });
      expect(await row(first.id)).toMatchObject({ gapWaived: true });
      const third = BookingSchema.parse((await extend(user, second.id, 60).expect(201)).body);
      expect(await row(third.id)).toMatchObject({ continuesBookingId: second.id });
      expect(await row(second.id)).toMatchObject({ gapWaived: true });
      expect(await row(first.id)).toMatchObject({ gapWaived: true });
      // The first can't be extended again: it is over, and carried on already.
      expect((await extend(user, first.id, 30).expect(409)).body).toMatchObject({
        code: 'EXTENSION_NOT_ALLOWED',
      });
      // Letting the third go gives the second its gap back, and the first keeps its waiver.
      await api(user, 'post', `/bookings/${third.id}/cancel`).expect(200);
      expect(await row(second.id)).toMatchObject({ gapWaived: false });
      expect(await row(first.id)).toMatchObject({ gapWaived: true });
    });

    it('keeps an extension to the car already parked, whatever plate the form sends', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      await api(user, 'post', `/bookings/${held.id}/confirm`)
        .send({ vehiclePlate: 'XYZ9999' })
        .expect(200);
      expect(await row(held.id)).toMatchObject({ vehiclePlate: 'IKB1234' });
    });

    it('still lets the driver report a car in the space after letting an extension go', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await parentOf(user, here, 'A1', {
        startsAt: new Date(Date.now() - 10 * MINUTE_MS),
      });
      const held = BookingSchema.parse((await extend(user, made.id, 30).expect(201)).body);
      await api(user, 'post', `/bookings/${held.id}/cancel`).expect(200);
      await api(user, 'post', `/bookings/${made.id}/occupied`).expect(200);
    });

    it('holds the gap rule in the database: waived means no gap, kept means the whole gap', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      const refused = (patch: Partial<typeof schema.bookings.$inferInsert>) =>
        db
          .update(schema.bookings)
          .set(patch)
          .where(eq(schema.bookings.id, made.id))
          .then(
            () => '',
            (error: unknown) =>
              (error as { cause?: { constraint?: string } }).cause?.constraint ?? 'other',
          );
      expect(await refused({ gapWaived: true })).toBe('bookings_gap_check');
      expect(await refused({ blockedUntil: made.endsAt })).toBe('bookings_gap_check');
      expect(await refused({ gapWaived: true, blockedUntil: made.endsAt })).toBe('');
    });

    it('gives the gap back only when nothing took the time meanwhile, and the release never fails', async () => {
      const [user, next] = [await driver(), await driver()];
      const here = await scene(['A1', 'B1']);
      const made = await parentOf(user, here, 'A1');
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      // Straight in the database, as support tooling might: the extension moves to another space, and a
      // stay starts on the first space where the parent ends, which the waived gap allows.
      await db
        .update(schema.bookings)
        .set({ spaceId: here.space['B1'] ?? null, spaceLabel: 'B1' })
        .where(eq(schema.bookings.id, held.id));
      await stay(next, here, 'A1', {
        startsAt: made.endsAt,
        endsAt: new Date(made.endsAt.getTime() + HOUR_MS),
      });
      await db
        .update(schema.bookings)
        .set({ status: 'released' })
        .where(eq(schema.bookings.id, held.id));
      const parent = await row(made.id);
      expect(parent.gapWaived).toBe(true);
      expect(parent.blockedUntil.toISOString()).toBe(made.endsAt.toISOString());
    });
  });

  describe('what else knows about an extension', () => {
    it('drops a queued "ending soon" when the stay is extended, and keeps it if the extension goes', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await parentOf(user, here, 'A1');
      expect(await reminderStillDue(db, 'booking-ending-soon', made.id)).toBe(true);
      const held = BookingSchema.parse((await extend(user, made.id, 60).expect(201)).body);
      // Even unpaid: while the extension holds the time, the stay isn't ending.
      expect(await reminderStillDue(db, 'booking-ending-soon', made.id)).toBe(false);
      await api(user, 'post', `/bookings/${held.id}/cancel`).expect(200);
      expect(await reminderStillDue(db, 'booking-ending-soon', made.id)).toBe(true);
    });

    it('keeps the owner from reporting an overstay on a stay that was extended', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      // The owner has run the listing since before this stay, so its history is theirs to read (#35).
      await db
        .update(schema.listingOwners)
        .set({ createdAt: new Date(Date.now() - 24 * HOUR_MS) })
        .where(eq(schema.listingOwners.locationId, here.id));
      const startsAt = new Date(Date.now() - 4 * HOUR_MS);
      const endsAt = new Date(Date.now() - 2 * HOUR_MS);
      const parent = await stay(user, here, 'A1', { startsAt, endsAt });
      await stay(user, here, 'A1', {
        startsAt: endsAt,
        endsAt: new Date(Date.now() + HOUR_MS),
        continuesBookingId: parent.id,
      });
      const listed = OwnerBookingListSchema.parse(
        (await api(owner, 'get', `/owner/bookings?status=past&listing=${here.id}`).expect(200))
          .body,
      );
      expect(listed.bookings.find((item) => item.id === parent.id)).toMatchObject({
        canReportOverstay: false,
      });
      const refused = await api(
        owner,
        'post',
        `/owner/listings/${here.id}/bookings/${parent.id}/overstay`,
      ).send({
        note: 'A grey Fiat stayed on.',
      });
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'BOOKING_NOT_ENDED' });
    });

    it('sends no "ending soon" for a stay that is extended, and none "starting soon" for the extension', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const startsAt = new Date(Date.now() - 2 * HOUR_MS);
      const endsAt = new Date(Date.now() + 20 * MINUTE_MS);
      const parent = await stay(user, here, 'A1', { startsAt, endsAt });
      // A stay just like it on another space, not extended: the positive control.
      const other = await scene(['B1']);
      const plain = await stay(user, other, 'B1', { startsAt, endsAt });
      await stay(user, here, 'A1', {
        startsAt: endsAt,
        endsAt: new Date(endsAt.getTime() + HOUR_MS),
        continuesBookingId: parent.id,
        confirmedAt: new Date(Date.now() - 24 * HOUR_MS),
      });
      await enqueueBookingReminders(db);
      const queued = await db
        .select({ key: schema.emailOutbox.dedupeKey })
        .from(schema.emailOutbox)
        .where(and(eq(schema.emailOutbox.userId, user.id)));
      const keys = queued.map((entry) => entry.key);
      expect(keys).toContain(`booking-ending-soon:${plain.id}`);
      expect(keys).not.toContain(`booking-ending-soon:${parent.id}`);
      expect(keys.filter((key) => key.startsWith('booking-starting-soon:'))).toEqual([]);
    });
  });
});
