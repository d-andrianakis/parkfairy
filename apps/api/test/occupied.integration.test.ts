import { randomUUID } from 'node:crypto';

import {
  BookingSchema,
  OCCUPIED_REPORT_MINUTES,
  OwnerBookingListSchema,
} from '@parkfairy/contracts';
import { type Database, schema } from '@parkfairy/database';
import { and, eq, inArray, like } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newBookingReference } from '../src/bookings/booking-reference.js';
import { ENV } from '../src/config/config.module.js';
import { loadEnv } from '../src/config/env.js';
import { DB } from '../src/database/database.module.js';
import { PAYMENTS } from '../src/payments/payments.tokens.js';
import { fakeStripe } from './fake-stripe.js';
import { createTestApp, signUpUser, type TestApp, type TestUser } from './test-app.js';

// "Someone is in my space" (5A.4, #88): moved to another free space of the listing, or refunded.
const HERE = { latitude: 35.52, longitude: 24.03 };
const PREFIX = 'it-occupied-';
const tag = randomUUID().slice(0, 8);
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

interface Scene {
  id: string;
  space: Record<string, string>;
}

describe('someone is in my space (5A.4)', () => {
  let app: TestApp;
  let db: Database;
  let owner: TestUser;
  let ownerProfileId: string;
  const users: TestUser[] = [];
  const visitors = new Map<string, string>();
  const stripe = fakeStripe();

  const api = (user: TestUser | null, method: 'get' | 'post', path: string) => {
    const call = request(app.getHttpServer())[method](`/v1${path}`);
    if (method !== 'get') call.set('Origin', ORIGIN);
    if (!user) return call;
    let address = visitors.get(user.id);
    if (!address) {
      address = `198.77.${Math.floor(visitors.size / 250)}.${(visitors.size % 250) + 1}`;
      visitors.set(user.id, address);
    }
    return call.set('Cookie', user.cookie).set('X-Forwarded-For', address);
  };
  const report = (user: TestUser | null, id: string) =>
    api(user, 'post', `/bookings/${id}/occupied`);
  async function driver(): Promise<TestUser> {
    const user = await signUpUser(app);
    users.push(user);
    return user;
  }

  /** A listing of its own, so no test's spaces are another's free ones. */
  async function scene(
    labels: string[],
    options: { gap?: 0 | 30 | 60; limits?: Record<string, { heightCm: number }> } = {},
  ): Promise<Scene> {
    const [listing] = await db
      .insert(schema.parkingLocations)
      .values({
        ownerId: ownerProfileId,
        slug: `${PREFIX}${tag}-${randomUUID().slice(0, 8)}`,
        name: 'Γκαράζ κατειλημμένης θέσης',
        address: 'Οδός Δοκιμής 7, Χανιά',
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
      .values(
        labels.map((label) => ({
          locationId: id,
          label,
          maxHeightCm: options.limits?.[label]?.heightCm ?? null,
        })),
      )
      .returning({ id: schema.parkingSpaces.id, label: schema.parkingSpaces.label });
    return { id, space: Object.fromEntries(spaces.map((s) => [s.label, s.id])) };
  }

  /** A confirmed booking whose stay began `startedMinutesAgo` ago and runs two more hours. */
  async function booked(
    user: TestUser,
    where: Scene,
    label: string,
    extra: Partial<typeof schema.bookings.$inferInsert> & { startedMinutesAgo?: number } = {},
  ) {
    const { startedMinutesAgo = 10, ...rest } = extra;
    const startsAt = new Date(Date.now() - startedMinutesAgo * MINUTE_MS);
    const endsAt = new Date(Date.now() + 2 * HOUR_MS);
    const gapMinutes = 30;
    const [row] = await db
      .insert(schema.bookings)
      .values({
        reference: newBookingReference(),
        userId: user.id,
        locationId: where.id,
        spaceId: where.space[label] ?? null,
        spaceLabel: label,
        listingName: 'Γκαράζ κατειλημμένης θέσης',
        listingAddress: 'Οδός Δοκιμής 7, Χανιά',
        listingLocale: 'el',
        startsAt,
        endsAt,
        gapMinutes,
        blockedUntil: new Date(endsAt.getTime() + gapMinutes * MINUTE_MS),
        status: 'confirmed',
        holdExpiresAt: new Date(Date.now() + 600_000),
        totalMinor: 700,
        currency: 'EUR',
        cancellationPolicy: 'oneDay',
        vehiclePlate: 'IKB1234',
        confirmedAt: new Date(startsAt.getTime() - 24 * HOUR_MS),
        commissionBps: 1000,
        ...rest,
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
  const emailsAbout = (id: string) =>
    db
      .select({ kind: schema.emailOutbox.kind, userId: schema.emailOutbox.userId })
      .from(schema.emailOutbox)
      .where(
        and(
          inArray(
            schema.emailOutbox.userId,
            users.map((user) => user.id),
          ),
          eq(schema.emailOutbox.dedupeKey, `booking:${id}:occupied:driver`),
        ),
      );
  const outboxFor = async (id: string) =>
    (
      await db
        .select({ kind: schema.emailOutbox.kind, userId: schema.emailOutbox.userId })
        .from(schema.emailOutbox)
        .where(like(schema.emailOutbox.dedupeKey, `booking:${id}:occupied:%`))
    ).sort((a, b) => a.kind.localeCompare(b.kind));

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
        .delete(schema.ledgerEntries)
        .where(inArray(schema.ledgerEntries.bookingId, bookingIds));
      await db
        .delete(schema.paymentDisputes)
        .where(inArray(schema.paymentDisputes.bookingId, bookingIds));
    }
    await db.delete(schema.bookings).where(inArray(schema.bookings.locationId, ids));
    await db.delete(schema.parkingLocations).where(inArray(schema.parkingLocations.id, ids));
  }

  beforeAll(async () => {
    // With Stripe, as production has it: a paid refund is asked of the (fake) gateway.
    app = await createTestApp([], (builder) =>
      builder
        .overrideProvider(PAYMENTS)
        .useValue(stripe.gateway)
        .overrideProvider(ENV)
        .useValue({ ...loadEnv(), bookingWithoutPayment: false }),
    );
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
      expect((await report(null, randomUUID()).send({}).expect(401)).body).toMatchObject({
        statusCode: 401,
      });
    });

    it("is a 404 for anyone else's booking, or none, and changes nothing", async () => {
      const [mine, other] = [await driver(), await driver()];
      const here = await scene(['A1', 'B1']);
      const made = await booked(mine, here, 'A1');
      for (const id of [made.id, randomUUID(), 'not-a-uuid']) {
        expect((await report(other, id).expect(404)).body).toMatchObject({
          code: 'BOOKING_NOT_FOUND',
        });
      }
      // The listing's own owner is no driver of it either.
      await report(owner, made.id).expect(404);
      expect(await row(made.id)).toMatchObject({ spaceLabel: 'A1', occupiedReportedAt: null });
    });

    it.each(['held', 'cancelled', 'expired', 'released'] as const)(
      'is refused for a %s booking',
      async (status) => {
        const user = await driver();
        const here = await scene(['A1', 'B1']);
        const extra =
          status === 'cancelled'
            ? { cancelledAt: new Date(), cancelledBy: 'driver' as const, refundMinor: 700 }
            : {};
        const made = await booked(user, here, 'A1', {
          status,
          ...(status === 'held' ? { vehiclePlate: null, confirmedAt: null } : {}),
          ...(status === 'expired' || status === 'released'
            ? { vehiclePlate: null, confirmedAt: null }
            : {}),
          ...extra,
        });
        const refused = await report(user, made.id).expect(409);
        expect(refused.body).toMatchObject({ code: 'BOOKING_NOT_ACTIVE' });
        expect((await row(made.id)).occupiedReportedAt).toBeNull();
      },
    );

    it('is refused before the stay starts and more than an hour after it', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const early = await booked(user, here, 'A1', { startedMinutesAgo: -5 });
      expect((await report(user, early.id).expect(409)).body).toMatchObject({
        code: 'OCCUPIED_OUT_OF_WINDOW',
      });
      const late = await booked(await driver(), here, 'B1', {
        startedMinutesAgo: OCCUPIED_REPORT_MINUTES + 1,
      });
      const lateDriver = users.at(-1);
      if (!lateDriver) throw new Error('No driver');
      expect((await report(lateDriver, late.id).expect(409)).body).toMatchObject({
        code: 'OCCUPIED_OUT_OF_WINDOW',
      });
      expect((await row(early.id)).occupiedReportedAt).toBeNull();
      expect((await row(late.id)).spaceLabel).toBe('B1');
    });

    it('is closed once the stay is over, even inside the hour', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const endsAt = new Date(Date.now() - 5 * MINUTE_MS);
      const used = await booked(user, here, 'A1', {
        startedMinutesAgo: 40,
        endsAt,
        blockedUntil: new Date(endsAt.getTime() + 30 * MINUTE_MS),
      });
      expect((await report(user, used.id).expect(409)).body).toMatchObject({
        code: 'OCCUPIED_OUT_OF_WINDOW',
      });
      expect(await row(used.id)).toMatchObject({ status: 'confirmed', spaceLabel: 'A1' });
    });

    it('is not for an extension of another stay, nor for a stay that one extends', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1', 'C1']);
      const parent = await booked(user, here, 'A1');
      const extension = await booked(user, here, 'A1', {
        startedMinutesAgo: -120,
        startsAt: parent.blockedUntil,
        endsAt: new Date(parent.blockedUntil.getTime() + 2 * HOUR_MS),
        blockedUntil: new Date(parent.blockedUntil.getTime() + 2.5 * HOUR_MS),
        continuesBookingId: parent.id,
      });
      // The extension has not started; the parent is support's, as moving it would split the chain.
      expect((await report(user, extension.id).expect(409)).body).toMatchObject({
        code: 'OCCUPIED_OUT_OF_WINDOW',
      });
      expect((await report(user, parent.id).expect(409)).body).toMatchObject({
        code: 'OCCUPIED_NEEDS_SUPPORT',
      });
      expect(await row(parent.id)).toMatchObject({ spaceLabel: 'A1', occupiedReportedAt: null });
    });

    it('is open from the moment the stay starts to the last minute of the hour', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1', {
        startedMinutesAgo: OCCUPIED_REPORT_MINUTES - 1,
      });
      await report(user, made.id).expect(200);
    });
  });

  describe('moving to a free space', () => {
    it('puts the driver in another free space at the same price, and says so on the booking', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1');
      const before = BookingSchema.parse((await api(user, 'get', `/bookings/${made.id}`)).body);
      expect(before.canReportOccupied).toBe(true);

      const response = await report(user, made.id).expect(200);
      const moved = BookingSchema.parse(response.body);
      expect(moved).toMatchObject({
        status: 'confirmed',
        spaceLabel: 'B1',
        spaceId: here.space['B1'],
        total: { amountMinor: 700 },
        occupied: { outcome: 'moved', fromSpaceLabel: 'A1' },
        canReportOccupied: false,
        refund: null,
      });
      expect(await row(made.id)).toMatchObject({
        spaceId: here.space['B1'],
        spaceLabel: 'B1',
        occupiedOutcome: 'moved',
        occupiedFromSpaceId: here.space['A1'],
        occupiedFromSpaceLabel: 'A1',
        status: 'confirmed',
        totalMinor: 700,
      });
      // Read again, it is the same.
      expect(
        BookingSchema.parse((await api(user, 'get', `/bookings/${made.id}`).expect(200)).body),
      ).toMatchObject({ occupied: { outcome: 'moved' }, spaceLabel: 'B1' });
    });

    it('is said once to a booking', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1', 'C1']);
      const made = await booked(user, here, 'A1');
      await report(user, made.id).expect(200);
      const placed = (await row(made.id)).spaceLabel;
      expect(['B1', 'C1']).toContain(placed);
      const again = await report(user, made.id).expect(409);
      expect(again.body).toMatchObject({ code: 'OCCUPIED_REPORTED' });
      expect((await row(made.id)).spaceLabel).toBe(placed);
    });

    it('skips spaces taken by other stays, by a hold running, and the gap after one', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1', 'C1', 'D1']);
      const made = await booked(user, here, 'A1');
      // B1: someone else's confirmed stay. C1: a hold that still runs.
      await booked(await driver(), here, 'B1');
      await booked(users.at(-1) ?? user, here, 'C1', {
        status: 'held',
        vehiclePlate: null,
        confirmedAt: null,
        holdExpiresAt: new Date(Date.now() + 600_000),
      });
      const moved = BookingSchema.parse((await report(user, made.id).expect(200)).body);
      expect(moved.spaceLabel).toBe('D1');
    });

    it('counts the owner’s gap: a stay ending just before this one starts still blocks the space', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1', 'C1']);
      const made = await booked(user, here, 'A1', { startedMinutesAgo: 10 });
      // Ended 5 minutes before this stay began, with a 30-minute gap that runs into it.
      const startsAt = new Date(made.startsAt.getTime() - 3 * HOUR_MS);
      const endsAt = new Date(made.startsAt.getTime() - 5 * MINUTE_MS);
      await booked(await driver(), here, 'B1', {
        startsAt,
        endsAt,
        blockedUntil: new Date(endsAt.getTime() + 30 * MINUTE_MS),
        confirmedAt: new Date(startsAt.getTime() - HOUR_MS),
      });
      const moved = BookingSchema.parse((await report(user, made.id).expect(200)).body);
      expect(moved.spaceLabel).toBe('C1');
    });

    it('lets go of a hold that ran out and was not swept yet, and takes its space', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1');
      const lapsed = await booked(await driver(), here, 'B1', {
        status: 'held',
        vehiclePlate: null,
        confirmedAt: null,
        holdExpiresAt: new Date(Date.now() - 60_000),
      });
      const moved = BookingSchema.parse((await report(user, made.id).expect(200)).body);
      expect(moved.spaceLabel).toBe('B1');
      expect((await row(lapsed.id)).status).toBe('expired');
    });

    it('does not use a space out of use, or one that another listing has', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1', 'C1']);
      await db
        .update(schema.parkingSpaces)
        .set({ isActive: false })
        .where(eq(schema.parkingSpaces.id, here.space['B1'] ?? ''));
      // A free space on another listing is not this listing's.
      await scene(['Z1']);
      const made = await booked(user, here, 'A1');
      const moved = BookingSchema.parse((await report(user, made.id).expect(200)).body);
      expect(moved.spaceLabel).toBe('C1');
    });

    it('picks a space the saved vehicle fits', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1', 'C1'], { limits: { B1: { heightCm: 150 } } });
      const [car] = await db
        .insert(schema.savedVehicles)
        .values({ userId: user.id, plate: 'IKB1234', heightCm: 200 })
        .returning({ id: schema.savedVehicles.id });
      const made = await booked(user, here, 'A1', { vehicleId: car?.id ?? null });
      const moved = BookingSchema.parse((await report(user, made.id).expect(200)).body);
      // B1 comes first by name and is too low for a 200 cm vehicle.
      expect(moved.spaceLabel).toBe('C1');
    });

    it('finds the space that fits however many too-small ones come first', async () => {
      const user = await driver();
      const labels = [
        'A1',
        ...Array.from({ length: 205 }, (_, i) => `S${String(i + 1).padStart(3, '0')}`),
      ];
      // S001 to S204 take nothing over 150 cm; S205 has no limit.
      const limits = Object.fromEntries(
        labels.filter((l) => l !== 'A1' && l !== 'S205').map((l) => [l, { heightCm: 150 }]),
      );
      const here = await scene(labels, { limits });
      const [car] = await db
        .insert(schema.savedVehicles)
        .values({ userId: user.id, plate: 'IKB1234', heightCm: 200 })
        .returning({ id: schema.savedVehicles.id });
      const made = await booked(user, here, 'A1', { vehicleId: car?.id ?? null });
      const moved = BookingSchema.parse((await report(user, made.id).expect(200)).body);
      expect(moved.spaceLabel).toBe('S205');
    });

    it('moves everyone when many report at once in one garage, whatever the spaces they race for', async () => {
      const drivers = await Promise.all(Array.from({ length: 8 }, () => driver()));
      const occupied = Array.from({ length: 8 }, (_, i) => `A${i + 1}`);
      const spare = Array.from({ length: 9 }, (_, i) => `B${i + 1}`);
      const here = await scene([...occupied, ...spare]);
      const made = await Promise.all(
        drivers.map((user, i) => booked(user, here, occupied[i] ?? 'A1')),
      );
      const answers = await Promise.all(drivers.map((user, i) => report(user, made[i]?.id ?? '')));
      expect(answers.map((answer) => answer.status)).toEqual(Array(8).fill(200));
      const after = await Promise.all(made.map((m) => row(m.id)));
      // Nobody refunded while a space was free, and no space taken twice.
      expect(after.map((r) => r.occupiedOutcome)).toEqual(Array(8).fill('moved'));
      expect(new Set(after.map((r) => r.spaceLabel)).size).toBe(8);
      expect(after.every((r) => r.spaceLabel.startsWith('B'))).toBe(true);
    });

    it('is refunded when the only free space is too small for the vehicle', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1'], { limits: { B1: { heightCm: 150 } } });
      const [car] = await db
        .insert(schema.savedVehicles)
        .values({ userId: user.id, plate: 'IKB1234', heightCm: 200 })
        .returning({ id: schema.savedVehicles.id });
      const made = await booked(user, here, 'A1', { vehicleId: car?.id ?? null });
      const outcome = BookingSchema.parse((await report(user, made.id).expect(200)).body);
      expect(outcome).toMatchObject({ status: 'cancelled', occupied: { outcome: 'refunded' } });
    });

    it('never sends a second driver into a space a car was found in', async () => {
      const [first, second] = [await driver(), await driver()];
      // A1 and A2 both have a car in them; B1 is the one free space.
      const here = await scene(['A1', 'A2', 'B1']);
      const one = await booked(first, here, 'A1');
      const two = await booked(second, here, 'A2');
      const moved = BookingSchema.parse((await report(first, one.id).expect(200)).body);
      expect(moved.spaceLabel).toBe('B1');
      // A1 shows free now, but the car is still there, and B1 is the first driver's: no space is left.
      const refunded = BookingSchema.parse((await report(second, two.id).expect(200)).body);
      expect(refunded).toMatchObject({ status: 'cancelled', occupied: { outcome: 'refunded' } });
    });

    it('moves two drivers at once into two different spaces, never the same one', async () => {
      const [first, second] = [await driver(), await driver()];
      const here = await scene(['A1', 'A2', 'B1', 'B2']);
      const one = await booked(first, here, 'A1');
      const two = await booked(second, here, 'A2');
      const [a, b] = await Promise.all([report(first, one.id), report(second, two.id)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const labels = [(await row(one.id)).spaceLabel, (await row(two.id)).spaceLabel].sort();
      // Both were moved, to the two spaces that were free, and not to each other's.
      expect(labels).toEqual(['B1', 'B2']);
      expect((await row(one.id)).status).toBe('confirmed');
      expect((await row(two.id)).status).toBe('confirmed');
    });

    it('is only one outcome when pressed twice at once', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1', 'C1']);
      const made = await booked(user, here, 'A1');
      const answers = await Promise.all([report(user, made.id), report(user, made.id)]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
      expect(await outboxFor(made.id)).toHaveLength(2);
    });
  });

  describe('refunded in full when no space is free', () => {
    it('cancels the booking and gives the whole price back, saying why', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await booked(user, here, 'A1');
      const response = await report(user, made.id).expect(200);
      const refunded = BookingSchema.parse(response.body);
      expect(refunded).toMatchObject({
        status: 'cancelled',
        refund: { amountMinor: 700 },
        occupied: { outcome: 'refunded', fromSpaceLabel: 'A1' },
        canReportOccupied: false,
      });
      expect(await row(made.id)).toMatchObject({
        status: 'cancelled',
        refundMinor: 700,
        // Nothing was paid on this machine, so nothing is owed back.
        refundStatus: null,
        occupiedOutcome: 'refunded',
        occupiedFromSpaceId: here.space['A1'],
      });
      expect((await report(user, made.id).expect(409)).body).toMatchObject({
        code: 'OCCUPIED_REPORTED',
      });
    });

    it('owes the refund at Stripe when the booking was paid', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await booked(user, here, 'A1', {
        paymentIntentId: `pi_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
        paymentStatus: 'succeeded',
        stripeChargeId: 'ch_test',
      });
      await report(user, made.id).expect(200);
      // The gateway was asked once, for the whole price; this fake has no such payment, as if Stripe
      // refused, so the refund stays owed for the worker and the driver is answered all the same.
      expect(stripe.gateway.refundCancelled).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ bookingId: made.id, amountMinor: 700 }),
        { quick: true },
      );
      expect(await row(made.id)).toMatchObject({
        status: 'cancelled',
        refundMinor: 700,
        refundStatus: 'owed',
        occupiedOutcome: 'refunded',
      });
    });

    it('records the refund Stripe made, and asks for it once', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await booked(user, here, 'A1', {
        paymentIntentId: `pi_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
        paymentStatus: 'succeeded',
        stripeChargeId: 'ch_test',
      });
      stripe.gateway.refundCancelled.mockResolvedValueOnce('re_000099Fake');
      await report(user, made.id).expect(200);
      expect(await row(made.id)).toMatchObject({
        refundStatus: 'sent',
        stripeRefundId: 're_000099Fake',
        refundMinor: 700,
      });
      // Said again, nothing more is asked of Stripe, and the booking stays as it was.
      stripe.gateway.refundCancelled.mockClear();
      await report(user, made.id).expect(409);
      await api(user, 'post', `/bookings/${made.id}/cancel`).expect(200);
      expect(stripe.gateway.refundCancelled).not.toHaveBeenCalled();
      expect(await row(made.id)).toMatchObject({ refundMinor: 700, cancelledBy: 'owner' });
    });

    it('asks Stripe for nothing when no space was free but nothing was paid, or when moved', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1', {
        paymentIntentId: `pi_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
        paymentStatus: 'succeeded',
        stripeChargeId: 'ch_test',
      });
      stripe.gateway.refundCancelled.mockClear();
      await report(user, made.id).expect(200);
      expect((await row(made.id)).occupiedOutcome).toBe('moved');
      expect(stripe.gateway.refundCancelled).not.toHaveBeenCalled();
    });

    it('sends a driver refunded twice lately to support, but still moves them when a space is free', async () => {
      const user = await driver();
      const old = await scene(['A1']);
      for (const days of [3, 40]) {
        const when = new Date(Date.now() - days * 24 * HOUR_MS);
        await booked(user, old, 'A1', {
          startedMinutesAgo: days * 24 * 60,
          endsAt: new Date(when.getTime() + 2 * HOUR_MS),
          blockedUntil: new Date(when.getTime() + 2.5 * HOUR_MS),
          status: 'cancelled',
          cancelledAt: when,
          cancelledBy: 'owner',
          refundMinor: 700,
          occupiedReportedAt: when,
          occupiedOutcome: 'refunded',
          occupiedFromSpaceLabel: 'A1',
        });
      }
      const alone = await scene(['A1']);
      const made = await booked(user, alone, 'A1');
      expect((await report(user, made.id).expect(409)).body).toMatchObject({
        code: 'OCCUPIED_NEEDS_SUPPORT',
      });
      expect(await row(made.id)).toMatchObject({ status: 'confirmed', occupiedReportedAt: null });
      // A free space makes it a move, which costs nobody anything, so no limit applies.
      const roomy = await scene(['A1', 'B1']);
      const other = await booked(user, roomy, 'A1');
      await report(user, other.id).expect(200);
      expect((await row(other.id)).occupiedOutcome).toBe('moved');
    });

    it('counts only claims from the last 90 days', async () => {
      const user = await driver();
      const old = await scene(['A1']);
      for (const days of [100, 120]) {
        const when = new Date(Date.now() - days * 24 * HOUR_MS);
        await booked(user, old, 'A1', {
          startedMinutesAgo: days * 24 * 60,
          endsAt: new Date(when.getTime() + 2 * HOUR_MS),
          blockedUntil: new Date(when.getTime() + 2.5 * HOUR_MS),
          status: 'cancelled',
          cancelledAt: when,
          cancelledBy: 'owner',
          refundMinor: 700,
          occupiedReportedAt: when,
          occupiedOutcome: 'refunded',
          occupiedFromSpaceLabel: 'A1',
        });
      }
      const alone = await scene(['A1']);
      const made = await booked(user, alone, 'A1');
      await report(user, made.id).expect(200);
      expect((await row(made.id)).occupiedOutcome).toBe('refunded');
    });

    it('leaves a payment the bank is disputing to support', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await booked(user, here, 'A1', {
        paymentIntentId: `pi_${randomUUID().replaceAll('-', '').slice(0, 20)}`,
        paymentStatus: 'succeeded',
        stripeChargeId: 'ch_test',
      });
      await db.insert(schema.paymentDisputes).values({
        bookingId: made.id,
        stripeDisputeId: `dp_it${randomUUID().replaceAll('-', '').slice(0, 20)}`,
        status: 'needs_response',
        reason: 'fraudulent',
        amountMinor: 700,
        currency: 'EUR',
      });
      const refused = await report(user, made.id).expect(409);
      expect(refused.body).toMatchObject({ code: 'OCCUPIED_NEEDS_SUPPORT' });
      expect(await row(made.id)).toMatchObject({ status: 'confirmed', occupiedReportedAt: null });
    });
  });

  describe('who is told', () => {
    it('writes one email to the driver and one to each owner, in the same transaction', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1');
      await report(user, made.id).expect(200);
      expect(await outboxFor(made.id)).toEqual(
        [
          { kind: 'booking-space-occupied', userId: user.id },
          { kind: 'booking-space-occupied-reported', userId: owner.id },
        ].sort((a, b) => a.kind.localeCompare(b.kind)),
      );
      const [driverEmail] = await emailsAbout(made.id);
      expect(driverEmail?.kind).toBe('booking-space-occupied');
      const [email] = await db
        .select({ payload: schema.emailOutbox.payload })
        .from(schema.emailOutbox)
        .where(eq(schema.emailOutbox.dedupeKey, `booking:${made.id}:occupied:owner:${owner.id}`));
      // No plate and no name, as with every booking email.
      expect(JSON.stringify(email?.payload)).not.toContain('IKB1234');
      expect(email?.payload.booking).toMatchObject({
        occupiedOutcome: 'moved',
        occupiedSpaceLabel: 'A1',
        spaceLabel: 'B1',
      });
    });

    it('also tells them when the driver is refunded', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await booked(user, here, 'A1');
      await report(user, made.id).expect(200);
      const kinds = (await outboxFor(made.id)).map((email) => email.kind);
      expect(kinds).toEqual(['booking-space-occupied', 'booking-space-occupied-reported']);
    });

    it('keeps a driver who has used up their emails to an owner from sending another', async () => {
      const user = await driver();
      const labels = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'];
      const here = await scene(labels);
      // Seven confirmations in the day are more than an owner is mailed for (L3).
      const made = await Promise.all(
        labels.slice(0, 7).map((label) => booked(user, here, label, { confirmedAt: new Date() })),
      );
      const first = made[0];
      if (!first) throw new Error('No booking');
      await report(user, first.id).expect(200);
      expect(await outboxFor(first.id)).toEqual([
        { kind: 'booking-space-occupied', userId: user.id },
      ]);
    });

    it('tells a co-owner as well, and nobody who is the driver themselves', async () => {
      const [driverUser, coOwner] = [await driver(), await driver()];
      const here = await scene(['A1', 'B1']);
      const [profile] = await db
        .insert(schema.ownerProfiles)
        .values({ userId: coOwner.id })
        .returning({ id: schema.ownerProfiles.id });
      await db
        .insert(schema.listingOwners)
        .values({ locationId: here.id, ownerId: profile?.id ?? '', role: 'co_owner', shareBps: 0 });
      const made = await booked(driverUser, here, 'A1');
      await report(driverUser, made.id).expect(200);
      const recipients = (await outboxFor(made.id))
        .filter((email) => email.kind === 'booking-space-occupied-reported')
        .map((email) => email.userId)
        .sort();
      expect(recipients).toEqual([owner.id, coOwner.id].sort());
      await db.delete(schema.listingOwners).where(eq(schema.listingOwners.locationId, here.id));
      await db.delete(schema.ownerProfiles).where(eq(schema.ownerProfiles.id, profile?.id ?? ''));
    });

    it('shows the owner a refund as a refund, on the cancelled list, without a plate or a name', async () => {
      const user = await driver();
      const here = await scene(['A1']);
      const made = await booked(user, here, 'A1');
      await report(user, made.id).expect(200);
      const list = OwnerBookingListSchema.parse(
        (await api(owner, 'get', `/owner/bookings?status=cancelled&listing=${here.id}`).expect(200))
          .body,
      );
      const [item] = list.bookings;
      expect(item).toMatchObject({
        state: 'cancelled',
        cancelledBy: 'owner',
        occupied: { outcome: 'refunded', fromSpaceLabel: 'A1' },
      });
      expect(JSON.stringify(item?.occupied)).not.toMatch(/IKB1234|Smoke|@/);
    });

    it('writes nothing for a refusal', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1', { startedMinutesAgo: -30 });
      await report(user, made.id).expect(409);
      expect(await outboxFor(made.id)).toEqual([]);
    });

    it('shows the owner what was found and what was done, on the list of their bookings', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1');
      await report(user, made.id).expect(200);
      const list = OwnerBookingListSchema.parse(
        (await api(owner, 'get', `/owner/bookings?status=upcoming&listing=${here.id}`).expect(200))
          .body,
      );
      expect(list.bookings).toHaveLength(1);
      expect(list.bookings[0]).toMatchObject({
        spaceLabel: 'B1',
        occupied: { outcome: 'moved', fromSpaceLabel: 'A1' },
      });
      // The driver's own words never reach it: only the space labels and the outcome.
      expect(JSON.stringify(list.bookings[0]?.occupied)).not.toContain(user.id);
    });
  });

  describe('what the database holds to', () => {
    const cause = (error: unknown) =>
      (error as { cause?: { constraint?: string } }).cause?.constraint ?? '';
    const refuse = async (extra: Partial<typeof schema.bookings.$inferInsert>) => {
      const user = await driver();
      const here = await scene(['A1']);
      return booked(user, here, 'A1', extra).then(
        () => '',
        (error: unknown) => cause(error),
      );
    };

    it('holds a report to all three columns, or none', async () => {
      const now = new Date();
      expect(await refuse({ occupiedOutcome: 'moved' })).toBe('bookings_occupied_check');
      expect(await refuse({ occupiedReportedAt: now, occupiedOutcome: 'moved' })).toBe(
        'bookings_occupied_check',
      );
      expect(await refuse({ occupiedReportedAt: now, occupiedFromSpaceLabel: 'A1' })).toBe(
        'bookings_occupied_check',
      );
      expect(
        await refuse({
          occupiedReportedAt: now,
          occupiedOutcome: 'swapped' as never,
          occupiedFromSpaceLabel: 'A1',
        }),
      ).toBe('bookings_occupied_check');
    });

    it('lets only a cancelled booking be a refunded one', async () => {
      expect(
        await refuse({
          occupiedReportedAt: new Date(),
          occupiedOutcome: 'refunded',
          occupiedFromSpaceLabel: 'A1',
        }),
      ).toBe('bookings_occupied_check');
    });

    it('keeps the label and forgets the space when the owner removes it', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1');
      await report(user, made.id).expect(200);
      await db
        .update(schema.bookings)
        .set({ spaceId: null })
        .where(eq(schema.bookings.id, made.id));
      await db
        .delete(schema.parkingSpaces)
        .where(eq(schema.parkingSpaces.id, here.space['A1'] ?? ''));
      expect(await row(made.id)).toMatchObject({
        occupiedFromSpaceId: null,
        occupiedFromSpaceLabel: 'A1',
      });
    });

    it('allows a booking whose space is gone to be reported, with no space to exclude', async () => {
      const user = await driver();
      const here = await scene(['A1', 'B1']);
      const made = await booked(user, here, 'A1');
      await db
        .update(schema.bookings)
        .set({ spaceId: null })
        .where(eq(schema.bookings.id, made.id));
      await report(user, made.id).expect(200);
      expect(await row(made.id)).toMatchObject({
        occupiedOutcome: 'moved',
        occupiedFromSpaceId: null,
        occupiedFromSpaceLabel: 'A1',
      });
    });
  });
});
