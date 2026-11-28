import { randomUUID } from 'node:crypto';

import {
  addDays,
  BookingListSchema,
  BookingPaymentSchema,
  BookingSchema,
  DEFAULT_TIME_ZONE,
  OPEN_REQUESTS_MAX,
  OwnerBookingRequestsSchema,
  OwnerListingSchema,
  ParkingListingDetailSchema,
  ParkingSearchResponseSchema,
  REQUEST_ANSWER_HOURS,
  zonedParts,
  zonedTimeToUtc,
} from '@parkfairy/contracts';
import {
  type Database,
  lapsedPayments,
  lapseUnansweredRequests,
  recordPaymentCanceled,
  schema,
} from '@parkfairy/database';
import { PaymentProviderError } from '@parkfairy/payments';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BookingsService } from '../src/bookings/bookings.service.js';
import { ENV } from '../src/config/config.module.js';
import { loadEnv } from '../src/config/env.js';
import { DB } from '../src/database/database.module.js';
import { PAYMENTS } from '../src/payments/payments.tokens.js';
import { fakeStripe, signedEvent } from './fake-stripe.js';
import { createTestApp, signUpUser, type TestApp, type TestUser } from './test-app.js';

// Chania: far from the demo areas and every other suite's point.
const HERE = { latitude: 35.5138, longitude: 24.018 };
const PREFIX = 'it-req-';
const tag = randomUUID().slice(0, 8);
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin;
const WEEK = [1, 2, 3, 4, 5, 6, 7];
const zone = DEFAULT_TIME_ZONE;
const today = zonedParts(new Date(), zone).date;
let nextOffset = 6;
const freshDay = () => addDays(today, nextOffset++);
const at = (day: string, time: string) => zonedTimeToUtc(day, time, zone)?.toISOString() ?? '';
const stayOn = (day: string) => ({ start: at(day, '10:00'), end: at(day, '12:00') });
const HALF_HOUR_MS = 30 * 60_000;
const HOUR_MS = 3_600_000;
/** A stay on the half hours starting `minutes` (rounded down to a step) from now, an hour long. */
const soon = (minutes: number) => {
  const start = Math.floor((Date.now() + minutes * 60_000) / HALF_HOUR_MS) * HALF_HOUR_MS;
  return { start: new Date(start).toISOString(), end: new Date(start + HOUR_MS).toISOString() };
};

describe('request-to-book (5A.8)', () => {
  let app: TestApp;
  let local: TestApp;
  let db: Database;
  const stripe = fakeStripe();
  const users: TestUser[] = [];
  let addresses = 0;
  const visitors = new Map<string, string>();

  const call = (
    on: TestApp,
    user: TestUser | null,
    method: 'get' | 'post' | 'put',
    path: string,
  ) => {
    const made = request(on.getHttpServer())[method](`/v1${path}`);
    if (method !== 'get') made.set('Origin', ORIGIN);
    if (!user) return made;
    let address = visitors.get(user.id);
    if (!address) {
      address = `198.21.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
      addresses++;
      visitors.set(user.id, address);
    }
    return made.set('Cookie', user.cookie).set('X-Forwarded-For', address);
  };
  const api = (user: TestUser | null, method: 'get' | 'post' | 'put', path: string) =>
    call(app, user, method, path);
  const deliver = ({ payload, signature }: { payload: string; signature: string }) =>
    request(app.getHttpServer())
      .post('/v1/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signature)
      .send(payload);

  async function person(): Promise<TestUser> {
    const user = await signUpUser(app);
    users.push(user);
    return user;
  }

  /** An owner with an active payout account, as booking needs (#5). */
  async function owner() {
    const user = await person();
    const [profile] = await db
      .insert(schema.ownerProfiles)
      .values({ userId: user.id, kind: 'individual' })
      .returning({ id: schema.ownerProfiles.id });
    const profileId = profile?.id ?? '';
    const accountId = `acct_rq${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    await db
      .insert(schema.payoutAccounts)
      .values({ ownerId: profileId, stripeAccountId: accountId, status: 'active' });
    stripe.accounts.set(accountId, 'active');
    return { user, profileId };
  }

  interface Listing {
    id: string;
    slug: string;
    spaceId: string;
    owner: TestUser;
  }

  async function listingOf(
    name: string,
    mode: 'instant' | 'request' = 'request',
  ): Promise<Listing> {
    const { user, profileId } = await owner();
    const slug = `${PREFIX}${tag}-${name}`;
    const [row] = await db
      .insert(schema.parkingLocations)
      .values({
        ownerId: profileId,
        slug,
        name: `Αίτημα ${name}`,
        address: 'Οδός Δοκιμής 8, Χανιά',
        areaId: 'syntagma',
        location: HERE,
        hourlyRateMinor: 200,
        bookingGapMinutes: 0,
        cancellationPolicy: 'oneDay',
        bookingMode: mode,
        status: 'published',
      })
      .returning({ id: schema.parkingLocations.id });
    const id = row?.id ?? '';
    await db
      .insert(schema.listingOwners)
      .values({ locationId: id, ownerId: profileId, role: 'primary', shareBps: 10_000 });
    const [space] = await db
      .insert(schema.parkingSpaces)
      .values({ locationId: id, label: 'R1' })
      .returning({ id: schema.parkingSpaces.id });
    await db
      .insert(schema.parkingOpeningHours)
      .values(
        WEEK.map((weekday) => ({ locationId: id, weekday, opensMinute: 0, closesMinute: 1440 })),
      );
    return { id, slug, spaceId: space?.id ?? '', owner: user };
  }

  const hold = (
    user: TestUser,
    listing: Listing,
    stay: { start: string; end: string },
    on: TestApp = app,
  ) =>
    call(on, user, 'post', '/bookings').send({
      listing: listing.slug,
      spaceId: listing.spaceId,
      ...stay,
    });
  const pay = (user: TestUser, id: string) =>
    api(user, 'post', `/bookings/${id}/payment`).send({ vehiclePlate: 'ΧΝΑ-4321' });
  const row = async (id: string) => {
    const [found] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, id));
    if (!found) throw new Error('No booking');
    return found;
  };
  const emailsAbout = (id: string) =>
    db
      .select({
        kind: schema.emailOutbox.kind,
        userId: schema.emailOutbox.userId,
        payload: schema.emailOutbox.payload,
      })
      .from(schema.emailOutbox)
      .where(sql`${schema.emailOutbox.payload} -> 'booking' ->> 'id' = ${id}`);
  const ledgerOf = (id: string) =>
    db
      .select({ kind: schema.ledgerEntries.kind, amountMinor: schema.ledgerEntries.amountMinor })
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.bookingId, id));
  const accept = (user: TestUser, listing: Listing, id: string) =>
    api(user, 'post', `/owner/listings/${listing.id}/requests/${id}/accept`);
  const decline = (user: TestUser, listing: Listing, id: string, reason: string = 'other') =>
    api(user, 'post', `/owner/listings/${listing.id}/requests/${id}/decline`).send({ reason });

  /** The card authorised, as Stripe tells us (the webhook). */
  async function authorise(intent: string) {
    stripe.setPayment(intent, { status: 'authorized' });
    await deliver(
      signedEvent('payment_intent.amount_capturable_updated', {
        id: intent,
        object: 'payment_intent',
      }),
    ).expect(200);
  }

  /** A driver's request on the listing, held, paid for by an authorisation and waiting. */
  async function requested(listing: Listing, stay = stayOn(freshDay())) {
    const driver = await person();
    const held = BookingSchema.parse((await hold(driver, listing, stay).expect(201)).body);
    BookingPaymentSchema.parse((await pay(driver, held.id).expect(200)).body);
    const intent = (await row(held.id)).paymentIntentId ?? '';
    await authorise(intent);
    return { driver, id: held.id, intent, stay };
  }

  async function removeOurs() {
    const ours = await db
      .select({ id: schema.parkingLocations.id })
      .from(schema.parkingLocations)
      .where(like(schema.parkingLocations.slug, `${PREFIX}%`));
    const ids = ours.map((found) => found.id);
    if (ids.length === 0) return;
    const theirs = db
      .select({ id: schema.bookings.id })
      .from(schema.bookings)
      .where(inArray(schema.bookings.locationId, ids));
    await db.delete(schema.ledgerEntries).where(inArray(schema.ledgerEntries.bookingId, theirs));
    await db.delete(schema.bookingPayees).where(inArray(schema.bookingPayees.bookingId, theirs));
    await db.delete(schema.bookings).where(inArray(schema.bookings.locationId, ids));
    await db.delete(schema.parkingLocations).where(inArray(schema.parkingLocations.id, ids));
  }

  let listing: Listing;

  beforeAll(async () => {
    app = await createTestApp([], (builder) =>
      builder
        .overrideProvider(PAYMENTS)
        .useValue(stripe.gateway)
        .overrideProvider(ENV)
        .useValue({ ...loadEnv(), bookingWithoutPayment: false }),
    );
    // A local run without Stripe (#33): the stand-in press.
    local = await createTestApp();
    db = app.get<Database>(DB);
    await removeOurs();
    listing = await listingOf('main');
  });

  beforeEach(() => {
    for (const fn of Object.values(stripe.gateway)) {
      if ('mockReset' in fn) fn.mockReset();
    }
  });

  afterAll(async () => {
    await removeOurs();
    const ids = users.map((user) => user.id);
    await db.delete(schema.emailOutbox).where(inArray(schema.emailOutbox.userId, ids));
    const profiles = await db
      .select({ id: schema.ownerProfiles.id })
      .from(schema.ownerProfiles)
      .where(inArray(schema.ownerProfiles.userId, ids));
    if (profiles.length > 0) {
      await db.delete(schema.payoutAccounts).where(
        inArray(
          schema.payoutAccounts.ownerId,
          profiles.map((found) => found.id),
        ),
      );
    }
    await local.close();
    await app.close();
  });

  it.each([
    ['get', `/owner/listings/${randomUUID()}/requests`],
    ['post', `/owner/listings/${randomUUID()}/requests/${randomUUID()}/accept`],
    ['post', `/owner/listings/${randomUUID()}/requests/${randomUUID()}/decline`],
    ['put', `/owner/listings/${randomUUID()}/booking-mode`],
  ] as const)('needs an account for %s %s', async (method, path) => {
    await api(null, method, path).send({}).expect(401);
  });

  describe('the listing’s setting (#94)', () => {
    it('is switched by its owners at any status, never by a manager or a stranger', async () => {
      const here = await listingOf('switch', 'instant');
      const manager = await person();
      await db.insert(schema.listingManagers).values({ locationId: here.id, userId: manager.id });
      const coOwner = await person();
      const [profile] = await db
        .insert(schema.ownerProfiles)
        .values({ userId: coOwner.id, kind: 'individual' })
        .returning({ id: schema.ownerProfiles.id });
      await db
        .insert(schema.listingOwners)
        .values({ locationId: here.id, ownerId: profile?.id ?? '', role: 'co_owner', shareBps: 0 });
      const path = `/owner/listings/${here.id}/booking-mode`;

      expect(
        (await api(here.owner, 'put', path).send({ mode: 'request' }).expect(200)).body,
      ).toEqual({
        mode: 'request',
      });
      // Live, with no review: it stays published.
      const [live] = await db
        .select({
          status: schema.parkingLocations.status,
          mode: schema.parkingLocations.bookingMode,
        })
        .from(schema.parkingLocations)
        .where(eq(schema.parkingLocations.id, here.id));
      expect(live).toEqual({ status: 'published', mode: 'request' });
      await api(coOwner, 'put', path).send({ mode: 'instant' }).expect(200);
      await api(manager, 'put', path).send({ mode: 'request' }).expect(404);
      await api(await person(), 'put', path)
        .send({ mode: 'request' })
        .expect(404);
      await api(here.owner, 'put', path).send({ mode: 'auction' }).expect(400);
      await api(here.owner, 'put', path).send({}).expect(400);
      const read = OwnerListingSchema.parse(
        (await api(here.owner, 'get', `/owner/listings/${here.id}`).expect(200)).body,
      );
      expect(read.bookingMode).toBe('instant');
    });

    it('is on the listing page and in search, which can leave request listings out (#97)', async () => {
      const instant = await listingOf('instant-one', 'instant');
      const day = freshDay();
      const detail = ParkingListingDetailSchema.parse(
        (await api(null, 'get', `/parking/${listing.slug}`).expect(200)).body,
      );
      expect(detail.bookingMode).toBe('request');
      const search = async (extra: Record<string, string> = {}) =>
        ParkingSearchResponseSchema.parse(
          (
            await api(null, 'get', '/parking/search')
              .query({
                latitude: HERE.latitude,
                longitude: HERE.longitude,
                ...stayOn(day),
                ...extra,
              })
              .expect(200)
          ).body,
        ).results.map((result) => [result.slug, result.bookingMode]);
      expect(await search()).toEqual(
        expect.arrayContaining([
          [listing.slug, 'request'],
          [instant.slug, 'instant'],
        ]),
      );
      const instantOnly = await search({ instant: 'true' });
      expect(instantOnly).toContainEqual([instant.slug, 'instant']);
      expect(instantOnly.map(([slug]) => slug)).not.toContain(listing.slug);
      await api(null, 'get', '/parking/search')
        .query({
          latitude: HERE.latitude,
          longitude: HERE.longitude,
          ...stayOn(day),
          instant: 'yes',
        })
        .expect(400);
    });
  });

  describe('asking (the driver)', () => {
    it('holds as a request, authorises the card without taking it, and waits for the owners', async () => {
      const manager = await person();
      await db
        .insert(schema.listingManagers)
        .values({ locationId: listing.id, userId: manager.id });
      const driver = await person();
      const stay = stayOn(freshDay());
      const held = BookingSchema.parse((await hold(driver, listing, stay).expect(201)).body);
      expect(held.status).toBe('held');
      expect(held.request).toEqual({ answerBy: null, answeredAt: null, declineReason: null });
      await pay(driver, held.id).expect(200);
      expect(stripe.gateway.createPayment).toHaveBeenCalledWith(
        expect.objectContaining({ bookingId: held.id, capture: 'manual' }),
      );
      const intent = (await row(held.id)).paymentIntentId ?? '';
      const before = Date.now();
      await authorise(intent);

      const stored = await row(held.id);
      expect(stored).toMatchObject({
        status: 'requested',
        isRequest: true,
        paymentStatus: 'authorized',
        vehiclePlate: 'XNA4321',
        confirmedAt: null,
      });
      // A day to answer: the stay is days away.
      const deadline = stored.holdExpiresAt.getTime();
      expect(deadline).toBeGreaterThanOrEqual(before + REQUEST_ANSWER_HOURS * HOUR_MS - 60_000);
      expect(deadline).toBeLessThanOrEqual(Date.now() + REQUEST_ANSWER_HOURS * HOUR_MS + 60_000);
      // Nothing taken, so nothing in the ledger.
      expect(await ledgerOf(held.id)).toEqual([]);
      const mail = await emailsAbout(held.id);
      expect(mail).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'booking-request-sent', userId: driver.id }),
          expect.objectContaining({ kind: 'booking-requested', userId: listing.owner.id }),
          expect.objectContaining({ kind: 'booking-requested', userId: manager.id }),
        ]),
      );
      expect(mail.find((email) => email.kind === 'booking-requested')?.payload).toMatchObject({
        booking: { answerBy: stored.holdExpiresAt.toISOString() },
      });
      // No plate and no name in what the emails keep.
      expect(JSON.stringify(mail)).not.toMatch(/XNA4321|Test Driver/);

      // The driver's page: waiting, by when; the payment page asks Stripe nothing more.
      const mine = BookingSchema.parse(
        (await api(driver, 'post', `/bookings/${held.id}/payment/settle`).expect(200)).body,
      );
      expect(mine.status).toBe('requested');
      expect(mine.request?.answerBy).toBe(stored.holdExpiresAt.toISOString());
      expect(stripe.gateway.payment).toHaveBeenCalledTimes(1);
      const upcoming = BookingListSchema.parse(
        (await api(driver, 'get', '/bookings').query({ when: 'upcoming' }).expect(200)).body,
      );
      expect(upcoming.bookings.map((booking) => booking.id)).toContain(held.id);

      // The space is taken while it waits: another driver can't hold it.
      const other = await person();
      expect((await hold(other, listing, stay).expect(409)).body).toMatchObject({
        code: 'SPACE_TAKEN',
      });
    });

    it('gives the owners until the start when it is less than a day off', async () => {
      const stay = soon(90);
      const { id } = await requested(listing, stay);
      expect((await row(id)).holdExpiresAt.toISOString()).toBe(stay.start);
    });

    it('is refused for a stay starting in under 30 minutes', async () => {
      const driver = await person();
      const refused = await hold(driver, listing, soon(29)).expect(409);
      expect(refused.body).toMatchObject({ code: 'REQUEST_TOO_SOON' });
    });

    it('allows a driver three open requests, and no fourth', async () => {
      const driver = await person();
      for (let made = 0; made < OPEN_REQUESTS_MAX; made++) {
        const held = BookingSchema.parse(
          (await hold(driver, listing, stayOn(freshDay())).expect(201)).body,
        );
        await pay(driver, held.id).expect(200);
        await authorise((await row(held.id)).paymentIntentId ?? '');
        expect((await row(held.id)).status).toBe('requested');
      }
      const refused = await hold(driver, listing, stayOn(freshDay())).expect(409);
      expect(refused.body).toMatchObject({ code: 'REQUEST_LIMIT' });
      // An instant listing isn't limited.
      const instant = await listingOf('limit-instant', 'instant');
      await hold(driver, instant, stayOn(freshDay())).expect(201);
    });

    it('withdraws a request: the hold on the card goes, and the owners can no longer accept', async () => {
      const { driver, id, intent } = await requested(listing);
      const withdrawn = BookingSchema.parse(
        (await api(driver, 'post', `/bookings/${id}/cancel`).send({ withdraw: true }).expect(200))
          .body,
      );
      expect(withdrawn.status).toBe('released');
      expect(stripe.gateway.cancelPayment).toHaveBeenCalledWith(intent);
      expect(await row(id)).toMatchObject({
        status: 'released',
        paymentStatus: 'canceled',
        vehiclePlate: null,
      });
      expect((await accept(listing.owner, listing, id).expect(409)).body).toMatchObject({
        code: 'REQUEST_NOT_OPEN',
      });
      expect(stripe.gateway.capturePayment).not.toHaveBeenCalled();
    });

    it('lets go of the card when the authorisation comes for a hold already let go', async () => {
      const driver = await person();
      const held = BookingSchema.parse(
        (await hold(driver, listing, stayOn(freshDay())).expect(201)).body,
      );
      await pay(driver, held.id).expect(200);
      const intent = (await row(held.id)).paymentIntentId ?? '';
      await api(driver, 'post', `/bookings/${held.id}/cancel`).send({}).expect(200);
      await authorise(intent);
      expect(stripe.gateway.cancelPayment).toHaveBeenCalledWith(intent);
      expect(await row(held.id)).toMatchObject({ status: 'released', paymentStatus: 'canceled' });
      expect((await emailsAbout(held.id)).map((email) => email.kind)).not.toContain(
        'booking-requested',
      );
    });

    it('keeps the request a hold was made under after the listing switches back to instant', async () => {
      const here = await listingOf('switch-back');
      const { id } = await requested(here);
      await api(here.owner, 'put', `/owner/listings/${here.id}/booking-mode`)
        .send({ mode: 'instant' })
        .expect(200);
      await accept(here.owner, here, id).expect(204);
      expect((await row(id)).status).toBe('confirmed');
      // A new hold is instant.
      const driver = await person();
      const held = BookingSchema.parse(
        (await hold(driver, here, stayOn(freshDay())).expect(201)).body,
      );
      expect(held.request).toBeNull();
    });
  });

  describe('answering (owners, co-owners and managers, #95)', () => {
    it('lists the requests waiting, soonest due first, with the driver and the car', async () => {
      const here = await listingOf('list');
      const later = await requested(here, stayOn(freshDay()));
      const sooner = await requested(here, soon(120));
      const manager = await person();
      await db.insert(schema.listingManagers).values({ locationId: here.id, userId: manager.id });
      for (const reader of [here.owner, manager]) {
        const list = OwnerBookingRequestsSchema.parse(
          (await api(reader, 'get', `/owner/listings/${here.id}/requests`).expect(200)).body,
        );
        expect(list.requests.map((one) => one.id)).toEqual([sooner.id, later.id]);
        expect(list.requests[0]).toMatchObject({
          vehiclePlate: 'XNA4321',
          driverName: 'Test Driver',
        });
        expect(list.more).toBe(false);
      }
      await api(await person(), 'get', `/owner/listings/${here.id}/requests`).expect(404);
      await api(here.owner, 'get', `/owner/listings/${listing.id}/requests`).expect(404);
    });

    it('accepts: the card is charged once and the booking confirmed, the driver told', async () => {
      const here = await listingOf('accept');
      const manager = await person();
      await db.insert(schema.listingManagers).values({ locationId: here.id, userId: manager.id });
      const { driver, id, intent } = await requested(here);
      await accept(manager, here, id).expect(204);
      expect(stripe.gateway.capturePayment).toHaveBeenCalledWith(intent, id);
      const stored = await row(id);
      expect(stored).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'succeeded',
        answeredByUserId: manager.id,
        stripeChargeId: `ch_${intent.slice(3)}`,
      });
      expect(stored.answeredAt).not.toBeNull();
      expect(await ledgerOf(id)).toEqual([{ kind: 'charge', amountMinor: stored.totalMinor }]);
      const payees = await db
        .select()
        .from(schema.bookingPayees)
        .where(eq(schema.bookingPayees.bookingId, id));
      expect(payees).toHaveLength(1);
      expect(await emailsAbout(id)).toContainEqual(
        expect.objectContaining({ kind: 'booking-confirmed', userId: driver.id }),
      );
      // The first answer counts: again is done, a decline after is refused, and nothing is taken twice.
      await accept(here.owner, here, id).expect(204);
      expect(stripe.gateway.capturePayment).toHaveBeenCalledOnce();
      expect((await decline(here.owner, here, id).expect(409)).body).toMatchObject({
        code: 'REQUEST_NOT_OPEN',
      });
      // A booking that stands now: the driver's page says it was a request, accepted.
      const page = BookingSchema.parse(
        (await api(driver, 'get', `/bookings/${id}`).expect(200)).body,
      );
      expect(page.status).toBe('confirmed');
      expect(page.request?.answeredAt).not.toBeNull();
      expect(page.request?.answerBy).toBeNull();
    });

    it('records who accepted even when Stripe’s webhook confirmed it first', async () => {
      const here = await listingOf('accept-race');
      const { id, intent } = await requested(here);
      // The capture's webhook lands between Stripe's answer and ours.
      stripe.gateway.capturePayment.mockImplementationOnce(async (pi, bookingId) => {
        const state = await stripe.gateway.capturePayment.getMockImplementation()?.(pi, bookingId);
        await deliver(
          signedEvent('payment_intent.succeeded', { id: intent, object: 'payment_intent' }),
        ).expect(200);
        if (!state) throw new Error('No capture');
        return state;
      });
      await accept(here.owner, here, id).expect(204);
      expect(await row(id)).toMatchObject({ status: 'confirmed', answeredByUserId: here.owner.id });
      expect(await ledgerOf(id)).toHaveLength(1);
    });

    it('declines with a set reason: nothing is taken, the driver told why (#96)', async () => {
      const here = await listingOf('decline');
      const { driver, id, intent } = await requested(here);
      await decline(here.owner, here, id, 'free text').expect(400);
      await api(here.owner, 'post', `/owner/listings/${here.id}/requests/${id}/decline`)
        .send({ reason: 'no_answer' })
        .expect(400);
      await decline(here.owner, here, id, 'vehicle_wont_fit').expect(204);
      expect(stripe.gateway.cancelPayment).toHaveBeenCalledWith(intent);
      expect(stripe.gateway.capturePayment).not.toHaveBeenCalled();
      expect(await row(id)).toMatchObject({
        status: 'declined',
        declineReason: 'vehicle_wont_fit',
        answeredByUserId: here.owner.id,
        paymentStatus: 'canceled',
        vehiclePlate: null,
      });
      expect(await ledgerOf(id)).toEqual([]);
      const declinedMail = (await emailsAbout(id)).find(
        (email) => email.kind === 'booking-request-declined',
      );
      expect(declinedMail).toMatchObject({
        userId: driver.id,
        payload: { booking: { declineReason: 'vehicle_wont_fit' } },
      });
      // Again is done; an accept after is refused.
      await decline(here.owner, here, id).expect(204);
      expect((await accept(here.owner, here, id).expect(409)).body).toMatchObject({
        code: 'REQUEST_NOT_OPEN',
      });
      const page = BookingSchema.parse(
        (await api(driver, 'get', `/bookings/${id}`).expect(200)).body,
      );
      expect(page.request?.declineReason).toBe('vehicle_wont_fit');
      const past = BookingListSchema.parse(
        (await api(driver, 'get', '/bookings').query({ when: 'past' }).expect(200)).body,
      );
      expect(past.bookings.map((booking) => booking.id)).toContain(id);
    });

    it('leaves a decline whose card Stripe couldn’t let go for the payments sweep', async () => {
      const here = await listingOf('decline-later');
      const { id, intent } = await requested(here);
      stripe.gateway.cancelPayment.mockRejectedValueOnce(new Error('down'));
      await decline(here.owner, here, id).expect(204);
      expect(await row(id)).toMatchObject({ status: 'declined', paymentStatus: 'authorized' });
      // Found at once (no late payment to wait for), and called off.
      const due = await lapsedPayments(db, new Date(Date.now() - HOUR_MS));
      expect(due.map((one) => one.id)).toContain(id);
      expect(due.find((one) => one.id === id)?.paymentIntentId).toBe(intent);
      await recordPaymentCanceled(db, id);
      expect((await row(id)).paymentStatus).toBe('canceled');
    });

    it('refuses to accept what can’t be booked now, and takes nothing', async () => {
      const here = await listingOf('closed');
      const day = freshDay();
      const { id } = await requested(here, stayOn(day));
      await db
        .insert(schema.parkingHoursExceptions)
        .values({ locationId: here.id, startsOn: day, endsOn: day });
      expect((await accept(here.owner, here, id).expect(409)).body).toMatchObject({
        code: 'LISTING_CLOSED',
      });
      expect(stripe.gateway.capturePayment).not.toHaveBeenCalled();
      expect((await row(id)).status).toBe('requested');
    });

    it('refuses one withdrawn at Stripe meanwhile, and records it', async () => {
      const here = await listingOf('gone');
      const { id, intent } = await requested(here);
      stripe.setPayment(intent, { status: 'canceled' });
      expect((await accept(here.owner, here, id).expect(409)).body).toMatchObject({
        code: 'REQUEST_NOT_OPEN',
      });
      expect(await row(id)).toMatchObject({ status: 'requested', paymentStatus: 'canceled' });
      expect(await ledgerOf(id)).toEqual([]);
    });

    it('is another listing’s, or a booking that isn’t a request: the same 404', async () => {
      const here = await listingOf('strangers');
      const { id } = await requested(here);
      await accept(listing.owner, listing, id).expect(404);
      await decline(await person(), here, id).expect(404);
      await accept(here.owner, here, randomUUID()).expect(404);
      await accept(here.owner, here, 'not-a-uuid').expect(404);
    });
  });

  describe('answers that meet (review 5A.8)', () => {
    it('refuses a withdrawal once the owners accepted: the booking stands, its terms untouched', async () => {
      const here = await listingOf('accept-then-withdraw');
      const { driver, id } = await requested(here);
      await accept(here.owner, here, id).expect(204);
      const refused = await api(driver, 'post', `/bookings/${id}/cancel`)
        .send({ withdraw: true })
        .expect(409);
      expect(refused.body).toMatchObject({ code: 'REQUEST_NOT_OPEN' });
      expect(await row(id)).toMatchObject({ status: 'confirmed', refundMinor: null });
      // Withdrawn already: asked again, it says so.
      const second = await requested(here);
      await api(second.driver, 'post', `/bookings/${second.id}/cancel`)
        .send({ withdraw: true })
        .expect(200);
      await api(second.driver, 'post', `/bookings/${second.id}/cancel`)
        .send({ withdraw: true })
        .expect(200);
    });

    it('holds a request being accepted against a withdrawal, a decline and the lapse sweep', async () => {
      const here = await listingOf('claimed');
      const { driver, id } = await requested(here);
      // Just about to lapse when the owner presses Accept.
      await db
        .update(schema.bookings)
        .set({ holdExpiresAt: new Date(Date.now() + 1000) })
        .where(eq(schema.bookings.id, id));
      const seen: number[] = [];
      stripe.gateway.capturePayment.mockImplementationOnce(async (pi, bookingId) => {
        seen.push(
          (await api(driver, 'post', `/bookings/${id}/cancel`).send({ withdraw: true })).status,
          (await decline(here.owner, here, id)).status,
        );
        await new Promise((resolve) => setTimeout(resolve, 1100));
        await lapseUnansweredRequests(db, new Date());
        const state = await stripe.gateway.capturePayment.getMockImplementation()?.(pi, bookingId);
        if (!state) throw new Error('No capture');
        return state;
      });
      await accept(here.owner, here, id).expect(204);
      expect(seen).toEqual([409, 409]);
      expect(await row(id)).toMatchObject({ status: 'confirmed', answeredByUserId: here.owner.id });
      expect(await ledgerOf(id)).toHaveLength(1);
    });

    it('gives the claim back when Stripe can’t capture, so the request can be answered again', async () => {
      const here = await listingOf('capture-failed');
      const { id } = await requested(here);
      stripe.gateway.capturePayment.mockRejectedValueOnce(new PaymentProviderError('api_error'));
      expect((await accept(here.owner, here, id).expect(503)).body).toMatchObject({
        code: 'PAYMENT_PROVIDER_ERROR',
      });
      expect(await row(id)).toMatchObject({
        status: 'requested',
        answeredAt: null,
        answeredByUserId: null,
      });
      await decline(here.owner, here, id).expect(204);
    });

    it('refunds in full, and never says accepted, when support takes the listing down mid-capture', async () => {
      const here = await listingOf('down-mid-capture');
      const { driver, id } = await requested(here);
      const bookings = app.get(BookingsService);
      stripe.gateway.capturePayment.mockImplementationOnce(async (pi, bookingId) => {
        await db.transaction((tx) => bookings.declineRequestsForStaff(tx, here.id));
        const state = await stripe.gateway.capturePayment.getMockImplementation()?.(pi, bookingId);
        if (!state) throw new Error('No capture');
        return state;
      });
      expect((await accept(here.owner, here, id).expect(409)).body).toMatchObject({
        code: 'REQUEST_NOT_OPEN',
      });
      expect(stripe.gateway.refundPayment).toHaveBeenCalledOnce();
      const stored = await row(id);
      expect(stored.status).not.toBe('confirmed');
      expect(stored.paymentStatus).toBe('refunded');
      expect((await ledgerOf(id)).map((entry) => entry.kind).sort()).toEqual(['charge', 'refund']);
      expect((await emailsAbout(id)).map((email) => email.kind)).not.toContain('booking-confirmed');
      expect(await emailsAbout(id)).toContainEqual(
        expect.objectContaining({ kind: 'booking-request-declined', userId: driver.id }),
      );
    });

    it('takes one capture’s money when two answer at once, both told it was accepted', async () => {
      const here = await listingOf('two-accept');
      const manager = await person();
      await db.insert(schema.listingManagers).values({ locationId: here.id, userId: manager.id });
      const { id } = await requested(here);
      const [first, second] = await Promise.all([
        accept(here.owner, here, id),
        accept(manager, here, id),
      ]);
      expect([first.status, second.status]).toEqual([204, 204]);
      expect(await ledgerOf(id)).toHaveLength(1);
      expect(
        (await emailsAbout(id)).filter((email) => email.kind === 'booking-confirmed'),
      ).toHaveLength(1);
    });

    it('sends the request’s emails once however often Stripe says the card was authorised', async () => {
      const here = await listingOf('repeat-webhook');
      const { id, intent } = await requested(here);
      await authorise(intent);
      expect(
        (await emailsAbout(id)).filter((email) => email.kind === 'booking-requested'),
      ).toHaveLength(1);
      expect(
        (await emailsAbout(id)).filter((email) => email.kind === 'booking-request-sent'),
      ).toHaveLength(1);
    });

    it('lets the card go for an authorisation of less than the total', async () => {
      const driver = await person();
      const held = BookingSchema.parse(
        (await hold(driver, listing, stayOn(freshDay())).expect(201)).body,
      );
      await pay(driver, held.id).expect(200);
      const intent = (await row(held.id)).paymentIntentId ?? '';
      stripe.setPayment(intent, { status: 'authorized', capturableMinor: 1 });
      await deliver(
        signedEvent('payment_intent.amount_capturable_updated', {
          id: intent,
          object: 'payment_intent',
        }),
      ).expect(200);
      expect(stripe.gateway.cancelPayment).toHaveBeenCalledWith(intent);
      expect(await row(held.id)).toMatchObject({ status: 'released', paymentStatus: 'canceled' });
    });

    it('refuses to send a request for a stay too close to answer, at the payment too', async () => {
      const here = await listingOf('too-close');
      const driver = await person();
      const held = BookingSchema.parse(
        (await hold(driver, here, stayOn(freshDay())).expect(201)).body,
      );
      // The stay moved close, as a hold kept long before its start would be (no gap here).
      const start = new Date(Date.now() + 10 * 60_000);
      const end = new Date(start.getTime() + HOUR_MS);
      await db
        .update(schema.bookings)
        .set({ startsAt: start, endsAt: end, blockedUntil: end })
        .where(eq(schema.bookings.id, held.id));
      expect((await pay(driver, held.id).expect(409)).body).toMatchObject({
        code: 'REQUEST_TOO_SOON',
      });
      expect(stripe.gateway.createPayment).not.toHaveBeenCalled();
    });

    it('tells the reader the mode, and whether they may change it', async () => {
      const here = await listingOf('mode-flag');
      const manager = await person();
      await db.insert(schema.listingManagers).values({ locationId: here.id, userId: manager.id });
      const read = async (who: TestUser) =>
        OwnerBookingRequestsSchema.parse(
          (await api(who, 'get', `/owner/listings/${here.id}/requests`).expect(200)).body,
        );
      expect(await read(here.owner)).toMatchObject({ bookingMode: 'request', canSetMode: true });
      expect(await read(manager)).toMatchObject({ bookingMode: 'request', canSetMode: false });
    });
  });

  describe('when nobody answers', () => {
    it('frees the space at the deadline, then declines it for want of an answer', async () => {
      const here = await listingOf('lapse');
      const { driver, id, stay } = await requested(here);
      await db
        .update(schema.bookings)
        .set({ holdExpiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.bookings.id, id));
      // Free by time, before any sweep: another driver can have it, and their hold declines it on the
      // way, the driver told at once.
      const other = await person();
      const taken = BookingSchema.parse((await hold(other, here, stay).expect(201)).body);
      expect(await row(id)).toMatchObject({ status: 'declined', declineReason: 'no_answer' });
      expect(await emailsAbout(id)).toContainEqual(
        expect.objectContaining({ kind: 'booking-request-expired', userId: driver.id }),
      );
      await api(other, 'post', `/bookings/${taken.id}/cancel`).send({}).expect(200);
      // Too late to answer.
      expect((await accept(here.owner, here, id).expect(409)).body).toMatchObject({
        code: 'REQUEST_NOT_OPEN',
      });
      // The sweep after finds nothing more to do with it.
      await lapseUnansweredRequests(db, new Date());
      expect(await row(id)).toMatchObject({
        status: 'declined',
        declineReason: 'no_answer',
        answeredAt: null,
        vehiclePlate: null,
        paymentStatus: 'authorized',
      });
      expect(await emailsAbout(id)).toContainEqual(
        expect.objectContaining({ kind: 'booking-request-expired', userId: driver.id }),
      );
      // Once: a second sweep sends nothing more.
      await lapseUnansweredRequests(db, new Date());
      expect(
        (await emailsAbout(id)).filter((email) => email.kind === 'booking-request-expired'),
      ).toHaveLength(1);
      // The card's hold is the payments sweep's, at once.
      expect((await lapsedPayments(db, new Date(0))).map((one) => one.id)).toContain(id);
    });

    it('declines a suspended listing’s requests, the drivers told', async () => {
      const here = await listingOf('suspended');
      const { driver, id } = await requested(here);
      const bookings = app.get(BookingsService);
      const declined = await db.transaction((tx) => bookings.declineRequestsForStaff(tx, here.id));
      expect(declined).toBe(1);
      expect(await row(id)).toMatchObject({
        status: 'declined',
        declineReason: 'listing_unavailable',
      });
      expect(await emailsAbout(id)).toContainEqual(
        expect.objectContaining({ kind: 'booking-request-declined', userId: driver.id }),
      );
    });
  });

  describe('the database', () => {
    it('refuses a request without its car, a declined one without a reason, an extension as one', async () => {
      const { id } = await requested(await listingOf('checks'));
      const refuse = (change: Partial<typeof schema.bookings.$inferInsert>) =>
        expect(
          db.update(schema.bookings).set(change).where(eq(schema.bookings.id, id)),
        ).rejects.toThrow();
      await refuse({ vehiclePlate: null });
      await refuse({ status: 'declined' });
      await refuse({ declineReason: 'other' });
      await refuse({ isRequest: false });
      await refuse({ answeredByUserId: users[0]?.id ?? null });
      const reason = await db
        .select({ declineReason: schema.bookings.declineReason })
        .from(schema.bookings)
        .where(and(eq(schema.bookings.id, id), eq(schema.bookings.status, 'requested')));
      expect(reason).toEqual([{ declineReason: null }]);
    });
  });

  describe('on a local run without Stripe (#33)', () => {
    it('confirms into a request, which the owners accept or decline with nothing to charge', async () => {
      const here = await listingOf('local');
      const driver = await signUpUser(local);
      users.push(driver);
      const confirmOn = (id: string) =>
        call(local, driver, 'post', `/bookings/${id}/confirm`).send({ vehiclePlate: 'ΧΝΑ-1111' });

      const first = BookingSchema.parse(
        (await hold(driver, here, stayOn(freshDay()), local).expect(201)).body,
      );
      const asked = BookingSchema.parse((await confirmOn(first.id).expect(200)).body);
      expect(asked.status).toBe('requested');
      expect(asked.request?.answerBy).not.toBeNull();
      await call(
        local,
        here.owner,
        'post',
        `/owner/listings/${here.id}/requests/${first.id}/accept`,
      ).expect(204);
      expect(await row(first.id)).toMatchObject({
        status: 'confirmed',
        answeredByUserId: here.owner.id,
      });

      const second = BookingSchema.parse(
        (await hold(driver, here, stayOn(freshDay()), local).expect(201)).body,
      );
      await confirmOn(second.id).expect(200);
      await call(
        local,
        here.owner,
        'post',
        `/owner/listings/${here.id}/requests/${second.id}/decline`,
      )
        .send({ reason: 'space_unavailable' })
        .expect(204);
      expect(await row(second.id)).toMatchObject({
        status: 'declined',
        declineReason: 'space_unavailable',
      });
    });
  });
});
