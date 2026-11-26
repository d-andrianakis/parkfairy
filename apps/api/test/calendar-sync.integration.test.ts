import { randomUUID } from 'node:crypto';

import {
  addDays,
  CALENDAR_SYNC_LIMITS,
  OwnerSpaceCalendarSchema,
  ParkingSearchResponseSchema,
  zonedParts,
  zonedTimeToUtc,
} from '@parkfairy/contracts';
import {
  calendarUrlContext,
  calendarUrlHashContext,
  claimDueImports,
  type Database,
  deleteEndedSpaceBlocks,
  type FieldCrypto,
  markImportFailed,
  saveImportedEvents,
  schema,
} from '@parkfairy/database';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newBookingReference } from '../src/bookings/booking-reference.js';
import { CALENDAR_CRYPTO } from '../src/calendar-sync/calendar-crypto.provider.js';
import { feedUid, hashFeedToken } from '../src/calendar-sync/calendar-sync.service.js';
import { FEED_READS_PER_MINUTE } from '../src/calendar-sync/feed-throttler.guard.js';
import { DB } from '../src/database/database.module.js';
import { createTestApp, signUpUser, type TestApp, type TestUser } from './test-app.js';

// Calendar sync (5A.7): blocks on a space, its private feed, and other sites' calendars.
const HERE = { latitude: 35.51, longitude: 24.02 };
const PREFIX = 'it-calsync-';
const tag = randomUUID().slice(0, 8);
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000').origin;
const ZONE = 'Europe/Athens';
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK = [1, 2, 3, 4, 5, 6, 7];

interface Scene {
  id: string;
  slug: string;
  space: Record<string, string>;
}

/** Lines as a calendar app unfolds them (a CRLF and a space continue a line). */
const unfoldIcs = (text: string) => text.replaceAll('\r\n ', '');
/** A day `days` from today on the listing's clock. */
const dayAhead = (days: number) => addDays(zonedParts(new Date(), ZONE).date, days);
/** The next half hour from `from`, plus `minutes`. */
const halfHourAfter = (minutes: number, from = Date.now()) =>
  new Date(Math.ceil(from / (30 * MINUTE_MS)) * 30 * MINUTE_MS + minutes * MINUTE_MS);

describe('calendar sync (5A.7)', () => {
  let app: TestApp;
  let db: Database;
  let crypto: FieldCrypto;
  let owner: TestUser;
  let ownerProfileId: string;
  const users: TestUser[] = [];
  const visitors = new Map<string, string>();

  const api = (user: TestUser | null, method: 'get' | 'post' | 'delete', path: string) => {
    const call = request(app.getHttpServer())[method](`/v1${path}`);
    if (method !== 'get') call.set('Origin', ORIGIN);
    if (!user) return call;
    let address = visitors.get(user.id);
    if (!address) {
      address = `198.78.${Math.floor(visitors.size / 250)}.${(visitors.size % 250) + 1}`;
      visitors.set(user.id, address);
    }
    return call.set('Cookie', user.cookie).set('X-Forwarded-For', address);
  };
  const base = (where: Scene) => `/owner/listings/${where.id}/calendar-sync`;
  const blocksOf = (where: Scene, label: string) =>
    `${base(where)}/spaces/${where.space[label]}/blocks`;
  async function person(): Promise<TestUser> {
    const user = await signUpUser(app);
    users.push(user);
    return user;
  }

  async function scene(labels: string[], { gap = 30 }: { gap?: 0 | 30 | 60 } = {}) {
    const slug = `${PREFIX}${tag}-${randomUUID().slice(0, 8)}`;
    const [listing] = await db
      .insert(schema.parkingLocations)
      .values({
        ownerId: ownerProfileId,
        slug,
        name: 'Γκαράζ ημερολογίου',
        address: 'Οδός Δοκιμής 9, Χανιά',
        areaId: 'syntagma',
        location: HERE,
        hourlyRateMinor: 200,
        bookingGapMinutes: gap,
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
    await db
      .insert(schema.parkingOpeningHours)
      .values(
        WEEK.map((weekday) => ({ locationId: id, weekday, opensMinute: 0, closesMinute: 1440 })),
      );
    return { id, slug, space: Object.fromEntries(spaces.map((s) => [s.label, s.id])) };
  }

  async function booking(
    user: TestUser,
    where: Scene,
    label: string,
    startsAt: Date,
    endsAt: Date,
    extra: Partial<typeof schema.bookings.$inferInsert> = {},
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
        listingName: 'Γκαράζ ημερολογίου',
        listingAddress: 'Οδός Δοκιμής 9, Χανιά',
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
        vehiclePlate: 'IKB4321',
        confirmedAt: new Date(),
        commissionBps: 1000,
        ...extra,
      })
      .returning();
    if (!row) throw new Error('No booking');
    return row;
  }

  async function imported(
    where: Scene,
    label: string,
    url = `https://cal.example.com/${randomUUID()}.ics`,
  ) {
    const id = randomUUID();
    const [row] = await db
      .insert(schema.spaceCalendarImports)
      .values({
        id,
        locationId: where.id,
        spaceId: where.space[label] ?? '',
        urlEncrypted: crypto.encrypt(url, calendarUrlContext(id)),
        urlHash: crypto.hash(url, calendarUrlHashContext(where.space[label] ?? '')),
        host: 'cal.example.com',
        // Not due: only the claims tests want one due.
        nextSyncAt: new Date(Date.now() + DAY_MS),
      })
      .returning();
    if (!row) throw new Error('No import');
    return { ...row, url };
  }
  /** The address as the worker reads it back. */
  const addressOf = (row: { id: string; urlEncrypted: string }) =>
    crypto.decrypt(row.urlEncrypted, calendarUrlContext(row.id));

  const blockInput = (startDay: string, startTime: string, endDay: string, endTime: string) => ({
    startDate: startDay,
    startTime,
    endDate: endDay,
    endTime,
    note: null,
  });

  async function removeOurs() {
    const ours = await db
      .select({ id: schema.parkingLocations.id })
      .from(schema.parkingLocations)
      .where(like(schema.parkingLocations.slug, `${PREFIX}%`));
    const ids = ours.map((found) => found.id);
    if (ids.length === 0) return;
    await db.delete(schema.bookings).where(inArray(schema.bookings.locationId, ids));
    await db.delete(schema.parkingLocations).where(inArray(schema.parkingLocations.id, ids));
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DB);
    crypto = app.get<FieldCrypto>(CALENDAR_CRYPTO);
    await removeOurs();
    owner = await person();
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

  describe('who may', () => {
    it('needs an account for the page and every write', async () => {
      const here = await scene(['A1']);
      await api(null, 'get', base(here)).expect(401);
      await api(null, 'post', blocksOf(here, 'A1'))
        .send(blockInput(dayAhead(3), '10:00', dayAhead(3), '12:00'))
        .expect(401);
      await api(null, 'post', `${base(here)}/spaces/${here.space.A1}/feed`)
        .send({ locale: 'en' })
        .expect(401);
    });

    it("is the same 404 for another's listing, an unknown one or a bad id, and writes nothing", async () => {
      const here = await scene(['A1']);
      const stranger = await person();
      for (const id of [here.id, randomUUID(), 'not-a-uuid']) {
        const body = (await api(stranger, 'get', `/owner/listings/${id}/calendar-sync`).expect(404))
          .body as { code: string };
        expect(body.code).toBe('LISTING_NOT_FOUND');
      }
      await api(stranger, 'post', blocksOf(here, 'A1'))
        .send(blockInput(dayAhead(3), '10:00', dayAhead(3), '12:00'))
        .expect(404);
      await api(stranger, 'post', `${base(here)}/spaces/${here.space.A1}/feed`)
        .send({ locale: 'en' })
        .expect(404);
      await api(stranger, 'post', `${base(here)}/spaces/${here.space.A1}/imports`)
        .send({ url: 'https://cal.example.com/a.ics' })
        .expect(404);
      const rows = await db
        .select()
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.locationId, here.id));
      expect(rows).toEqual([]);
    });

    it('lets a manager do it all (#69), and a space of another listing is SPACE_NOT_FOUND', async () => {
      const here = await scene(['A1']);
      const elsewhere = await scene(['Z9']);
      const manager = await person();
      await db.insert(schema.listingManagers).values({ locationId: here.id, userId: manager.id });
      await api(manager, 'get', base(here)).expect(200);
      await api(manager, 'post', blocksOf(here, 'A1'))
        .send(blockInput(dayAhead(3), '10:00', dayAhead(3), '12:00'))
        .expect(201);
      const body = (
        await api(manager, 'post', `${base(here)}/spaces/${elsewhere.space.Z9}/blocks`)
          .send(blockInput(dayAhead(3), '10:00', dayAhead(3), '12:00'))
          .expect(404)
      ).body as { code: string };
      expect(body.code).toBe('SPACE_NOT_FOUND');
    });

    it('refuses a write from another site (OriginGuard)', async () => {
      const here = await scene(['A1']);
      await request(app.getHttpServer())
        .post(`/v1${blocksOf(here, 'A1')}`)
        .set('Cookie', owner.cookie)
        .set('Origin', 'https://evil.example')
        .send(blockInput(dayAhead(3), '10:00', dayAhead(3), '12:00'))
        .expect(403);
    });
  });

  describe('the page', () => {
    it('shows the first space by label unless another is asked for, with its blocks in order', async () => {
      const here = await scene(['B2', 'A1']);
      await api(owner, 'post', blocksOf(here, 'B2'))
        .send(blockInput(dayAhead(4), '10:00', dayAhead(4), '11:00'))
        .expect(201);
      const first = OwnerSpaceCalendarSchema.parse(
        (await api(owner, 'get', base(here)).expect(200)).body,
      );
      expect(first.spaces.map((one) => one.label)).toEqual(['A1', 'B2']);
      expect(first.space).toMatchObject({ label: 'A1', blocks: [], feed: null, imports: [] });
      const second = OwnerSpaceCalendarSchema.parse(
        (await api(owner, 'get', `${base(here)}?space=${here.space.B2}`).expect(200)).body,
      );
      expect(second.space?.label).toBe('B2');
      expect(second.space?.blocks).toHaveLength(1);
      expect(second.space?.blocks[0]).toMatchObject({ source: 'owner', importId: null });
      // A space of no listing of theirs shows the first, as a link edited by hand would want.
      const other = OwnerSpaceCalendarSchema.parse(
        (await api(owner, 'get', `${base(here)}?space=${randomUUID()}`).expect(200)).body,
      );
      expect(other.space?.label).toBe('A1');
    });
  });

  describe('blocks', () => {
    it('saves on the listing’s clock, and refuses the owner’s own overlap', async () => {
      const here = await scene(['A1']);
      const made = (
        await api(owner, 'post', blocksOf(here, 'A1'))
          .send({
            ...blockInput(dayAhead(5), '22:00', dayAhead(6), '02:00'),
            note: ' Δική μου χρήση ',
          })
          .expect(201)
      ).body as { start: string; end: string; note: string };
      expect(zonedParts(new Date(made.start), ZONE)).toMatchObject({
        date: dayAhead(5),
        time: '22:00',
      });
      expect(zonedParts(new Date(made.end), ZONE)).toMatchObject({
        date: dayAhead(6),
        time: '02:00',
      });
      expect(made.note).toBe('Δική μου χρήση');
      const clash = (
        await api(owner, 'post', blocksOf(here, 'A1'))
          .send(blockInput(dayAhead(6), '01:00', dayAhead(6), '03:00'))
          .expect(409)
      ).body as { code: string };
      expect(clash.code).toBe('BLOCK_OVERLAP');
      // Right after it is fine: ranges are half-open.
      await api(owner, 'post', blocksOf(here, 'A1'))
        .send(blockInput(dayAhead(6), '02:00', dayAhead(6), '03:00'))
        .expect(201);
    });

    it('refuses an end before the start, and a time already over', async () => {
      const here = await scene(['A1']);
      await api(owner, 'post', blocksOf(here, 'A1'))
        .send(blockInput(dayAhead(5), '12:00', dayAhead(5), '10:00'))
        .expect(400);
      const past = halfHourAfter(-120);
      const end = halfHourAfter(-60);
      const at = (d: Date) => zonedParts(d, ZONE);
      const body = (
        await api(owner, 'post', blocksOf(here, 'A1'))
          .send(blockInput(at(past).date, at(past).time, at(end).date, at(end).time))
          .expect(409)
      ).body as { code: string };
      expect(body.code).toBe('BLOCK_IN_PAST');
    });

    it('is refused over a booking, its gap counted, and over a running hold, but not a lapsed one (#27)', async () => {
      const here = await scene(['A1', 'B1']);
      const driver = await person();
      const start = halfHourAfter((3 * DAY_MS) / MINUTE_MS);
      const end = new Date(start.getTime() + 2 * HOUR_MS);
      await booking(driver, here, 'A1', start, end);
      const at = (d: Date) => zonedParts(d, ZONE);
      // Starting in the booking's 30-minute gap after it ends.
      const gapStart = new Date(end.getTime());
      const gapEnd = new Date(end.getTime() + HOUR_MS);
      const refused = (
        await api(owner, 'post', blocksOf(here, 'A1'))
          .send(blockInput(at(gapStart).date, at(gapStart).time, at(gapEnd).date, at(gapEnd).time))
          .expect(409)
      ).body as { code: string; bookings: number };
      expect(refused).toMatchObject({ code: 'SPACE_BOOKED', bookings: 1 });
      // After the gap: free.
      const later = new Date(end.getTime() + 30 * MINUTE_MS);
      await api(owner, 'post', blocksOf(here, 'A1'))
        .send(blockInput(at(later).date, at(later).time, at(gapEnd).date, at(gapEnd).time))
        .expect(201);
      // A running hold on B1 counts; one past its time doesn't.
      const hold = await booking(driver, here, 'B1', start, end, {
        status: 'held',
        confirmedAt: null,
      });
      await api(owner, 'post', blocksOf(here, 'B1'))
        .send(blockInput(at(start).date, at(start).time, at(end).date, at(end).time))
        .expect(409);
      await db
        .update(schema.bookings)
        .set({ holdExpiresAt: new Date(Date.now() - MINUTE_MS) })
        .where(eq(schema.bookings.id, hold.id));
      await api(owner, 'post', blocksOf(here, 'B1'))
        .send(blockInput(at(start).date, at(start).time, at(end).date, at(end).time))
        .expect(201);
    });

    it('keeps to the limit of upcoming blocks, ended ones not counted', async () => {
      const here = await scene(['A1']);
      const spaceId = here.space.A1 ?? '';
      const hour = halfHourAfter((10 * DAY_MS) / MINUTE_MS).getTime();
      await db.insert(schema.parkingSpaceBlocks).values([
        // Ended: removed by the next add.
        {
          locationId: here.id,
          spaceId,
          source: 'owner',
          startsAt: halfHourAfter(-180),
          endsAt: halfHourAfter(-120),
        },
        ...Array.from({ length: CALENDAR_SYNC_LIMITS.blocksPerSpace - 1 }, (_, i) => ({
          locationId: here.id,
          spaceId,
          source: 'owner' as const,
          startsAt: new Date(hour + i * HOUR_MS),
          endsAt: new Date(hour + i * HOUR_MS + 30 * MINUTE_MS),
        })),
      ]);
      await api(owner, 'post', blocksOf(here, 'A1'))
        .send(blockInput(dayAhead(2), '10:00', dayAhead(2), '11:00'))
        .expect(201);
      const full = (
        await api(owner, 'post', blocksOf(here, 'A1'))
          .send(blockInput(dayAhead(2), '12:00', dayAhead(2), '13:00'))
          .expect(409)
      ).body as { code: string };
      expect(full.code).toBe('BLOCK_LIMIT');
    });

    it('removes an owner’s block once; an imported one, a bad id or another space’s is a 404', async () => {
      const here = await scene(['A1', 'B1']);
      const made = (
        await api(owner, 'post', blocksOf(here, 'A1'))
          .send(blockInput(dayAhead(3), '10:00', dayAhead(3), '11:00'))
          .expect(201)
      ).body as { id: string };
      await api(owner, 'delete', `${blocksOf(here, 'B1')}/${made.id}`).expect(404);
      await api(owner, 'delete', `${blocksOf(here, 'A1')}/not-a-uuid`).expect(404);
      await api(owner, 'delete', `${base(here)}/spaces/not-a-uuid/blocks/${made.id}`).expect(404);
      await api(owner, 'delete', `${blocksOf(here, 'A1')}/${made.id}`).expect(204);
      await api(owner, 'delete', `${blocksOf(here, 'A1')}/${made.id}`).expect(404);
      const source = await imported(here, 'A1');
      await saveImportedEvents(
        db,
        source.id,
        [{ start: halfHourAfter(600), end: halfHourAfter(660) }],
        false,
      );
      const [block] = await db
        .select()
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.importId, source.id));
      await api(owner, 'delete', `${blocksOf(here, 'A1')}/${block?.id}`).expect(404);
    });
  });

  describe('what a block keeps from drivers', () => {
    it('refuses a hold on the blocked space, gap counted, and lets the other space be held', async () => {
      const here = await scene(['A1', 'B1']);
      const driver = await person();
      const start = halfHourAfter((2 * DAY_MS) / MINUTE_MS);
      const end = new Date(start.getTime() + 2 * HOUR_MS);
      // A block starting 15 minutes into the listing's 30-minute gap after the stay.
      await db.insert(schema.parkingSpaceBlocks).values({
        locationId: here.id,
        spaceId: here.space.A1 ?? '',
        source: 'owner',
        startsAt: end,
        endsAt: new Date(end.getTime() + HOUR_MS),
      });
      const body = (
        await api(driver, 'post', '/bookings')
          .send({
            listing: here.slug,
            spaceId: here.space.A1,
            start: start.toISOString(),
            end: end.toISOString(),
          })
          .expect(409)
      ).body as { code: string };
      expect(body.code).toBe('SPACE_TAKEN');
      await api(driver, 'post', '/bookings')
        .send({
          listing: here.slug,
          spaceId: here.space.B1,
          start: start.toISOString(),
          end: end.toISOString(),
        })
        .expect(201);
    });

    it('refuses to confirm a hold an imported calendar has since blocked', async () => {
      const here = await scene(['A1']);
      const driver = await person();
      const start = halfHourAfter((2 * DAY_MS) / MINUTE_MS);
      const end = new Date(start.getTime() + 2 * HOUR_MS);
      const held = (
        await api(driver, 'post', '/bookings')
          .send({
            listing: here.slug,
            spaceId: here.space.A1,
            start: start.toISOString(),
            end: end.toISOString(),
          })
          .expect(201)
      ).body as { id: string };
      const source = await imported(here, 'A1');
      await saveImportedEvents(
        db,
        source.id,
        [{ start, end: new Date(start.getTime() + HOUR_MS) }],
        false,
      );
      const body = (
        await api(driver, 'post', `/bookings/${held.id}/confirm`)
          .send({ vehiclePlate: 'IKB1234' })
          .expect(409)
      ).body as { code: string };
      expect(body.code).toBe('SPACE_TAKEN');
    });

    it('stops the extension offer where a block begins', async () => {
      const here = await scene(['A1'], { gap: 0 });
      const driver = await person();
      const end = halfHourAfter(60);
      const parent = await booking(driver, here, 'A1', new Date(Date.now() - 30 * MINUTE_MS), end, {
        gapMinutes: 0,
      });
      await db.insert(schema.parkingSpaceBlocks).values({
        locationId: here.id,
        spaceId: here.space.A1 ?? '',
        source: 'owner',
        startsAt: new Date(end.getTime() + 60 * MINUTE_MS),
        endsAt: new Date(end.getTime() + 300 * MINUTE_MS),
      });
      const offer = (await api(driver, 'get', `/bookings/${parent.id}/extension`).expect(200))
        .body as {
        options: { minutes: number; unavailable: string | null }[];
      };
      expect(offer.options.map((one) => [one.minutes, one.unavailable])).toEqual([
        [30, null],
        [60, null],
        [120, 'taken'],
        [240, 'taken'],
      ]);
    });
  });

  describe('the feed', () => {
    const tokenOf = (url: string) =>
      /\/calendar\/feeds\/([A-Za-z0-9_-]{43})\.ics$/.exec(url)?.[1] ?? '';
    const read = (token: string) =>
      request(app.getHttpServer()).get(`/v1/calendar/feeds/${token}.ics`);

    it("holds the space's bookings, own blocks and closures, and nothing personal", async () => {
      const here = await scene(['A1', 'B1']);
      const driver = await person();
      const start = halfHourAfter((3 * DAY_MS) / MINUTE_MS);
      const stay = await booking(driver, here, 'A1', start, new Date(start.getTime() + HOUR_MS));
      const elsewhere = await booking(
        driver,
        here,
        'B1',
        start,
        new Date(start.getTime() + HOUR_MS),
      );
      const cancelled = await booking(
        driver,
        here,
        'A1',
        new Date(start.getTime() + 5 * HOUR_MS),
        new Date(start.getTime() + 6 * HOUR_MS),
        {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: 'driver',
          refundMinor: 700,
        },
      );
      await api(owner, 'post', blocksOf(here, 'A1'))
        .send({ ...blockInput(dayAhead(8), '10:00', dayAhead(8), '12:00'), note: 'Secret note' })
        .expect(201);
      const source = await imported(here, 'A1');
      await saveImportedEvents(
        db,
        source.id,
        [{ start: halfHourAfter(9 * 24 * 60), end: halfHourAfter(9 * 24 * 60 + 60) }],
        false,
      );
      const [closure] = await db
        .insert(schema.parkingHoursExceptions)
        .values({ locationId: here.id, startsOn: dayAhead(12), endsOn: dayAhead(13) })
        .returning();
      const made = (
        await api(owner, 'post', `${base(here)}/spaces/${here.space.A1}/feed`)
          .send({ locale: 'el' })
          .expect(201)
      ).body as { url: string };
      expect(made.url).toMatch(
        /^https?:\/\/[^/]+\/api\/v1\/calendar\/feeds\/[A-Za-z0-9_-]{43}\.ics$/,
      );
      const response = await read(tokenOf(made.url)).expect(200);
      expect(response.headers['content-type']).toMatch(/^text\/calendar/);
      expect(response.headers['cache-control']).toContain('no-store');
      const text = response.text.replace(/\r\n /g, '');
      expect(text).toContain(`UID:${feedUid('booking', stay.id)}`);
      expect(text).toContain('SUMMARY:Κράτηση');
      expect(text).toContain(`UID:${feedUid('closure', closure?.id ?? '')}`);
      expect(text).toContain('SUMMARY:Μη διαθέσιμη');
      // The listing's name, a comma (escaped, as iCalendar text is), then the space.
      expect(text).toContain(String.raw`X-WR-CALNAME:Parkfairy: Γκαράζ ημερολογίου\, θέση A1`);
      for (const absent of [
        // No id of ours goes to a third party's calendar (security review).
        stay.id,
        elsewhere.id,
        cancelled.id,
        stay.reference,
        'IKB4321',
        'Secret note',
        driver.email,
        'cal.example.com',
      ]) {
        expect(text).not.toContain(absent);
      }
      // Imported blocks stay out of it, or two sites importing each other would loop.
      expect(text.match(/UID:block-/g)).toHaveLength(1);
      // Its reading is noted, for the page.
      const [row] = await db
        .select()
        .from(schema.spaceCalendarFeeds)
        .where(eq(schema.spaceCalendarFeeds.tokenHash, hashFeedToken(tokenOf(made.url))));
      expect(row?.lastFetchedAt).not.toBeNull();
    });

    it('stops the old address when a new one is made, and every address when sharing stops', async () => {
      const here = await scene(['A1']);
      const feedPath = `${base(here)}/spaces/${here.space.A1}/feed`;
      const first = (await api(owner, 'post', feedPath).send({ locale: 'en' }).expect(201))
        .body as { url: string };
      const second = (await api(owner, 'post', feedPath).send({ locale: 'en' }).expect(201))
        .body as { url: string };
      await read(tokenOf(first.url)).expect(404);
      const english = await read(tokenOf(second.url)).expect(200);
      expect(unfoldIcs(english.text)).toContain(
        String.raw`X-WR-CALNAME:Parkfairy: Γκαράζ ημερολογίου\, space A1`,
      );
      await api(owner, 'delete', feedPath).expect(204);
      await read(tokenOf(second.url)).expect(404);
    });

    it('reads nothing for someone no longer on the listing, or suspended, or a made-up address', async () => {
      const here = await scene(['A1']);
      const manager = await person();
      await db.insert(schema.listingManagers).values({ locationId: here.id, userId: manager.id });
      const feedPath = `${base(here)}/spaces/${here.space.A1}/feed`;
      const made = (await api(manager, 'post', feedPath).send({ locale: 'en' }).expect(201))
        .body as { url: string };
      await read(tokenOf(made.url)).expect(200);
      await db
        .delete(schema.listingManagers)
        .where(
          and(
            eq(schema.listingManagers.locationId, here.id),
            eq(schema.listingManagers.userId, manager.id),
          ),
        );
      await read(tokenOf(made.url)).expect(404);
      const mine = (await api(owner, 'post', feedPath).send({ locale: 'en' }).expect(201)).body as {
        url: string;
      };
      await db
        .update(schema.users)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.users.id, owner.id));
      try {
        await read(tokenOf(mine.url)).expect(404);
      } finally {
        await db
          .update(schema.users)
          .set({ suspendedAt: null })
          .where(eq(schema.users.id, owner.id));
      }
      for (const file of ['x'.repeat(43) + '.ics', 'short.ics', `${tokenOf(mine.url)}.txt`]) {
        expect(
          (await request(app.getHttpServer()).get(`/v1/calendar/feeds/${file}`).expect(404)).body,
        ).toMatchObject({
          code: 'FEED_NOT_FOUND',
        });
      }
    });

    it('leaves out an event that can’t be written rather than failing', async () => {
      const here = await scene(['A1']);
      // A closure past year 9999's last day has no day after it.
      await db
        .insert(schema.parkingHoursExceptions)
        .values({ locationId: here.id, startsOn: '9999-12-31', endsOn: '9999-12-31' });
      const made = (
        await api(owner, 'post', `${base(here)}/spaces/${here.space.A1}/feed`)
          .send({ locale: 'en' })
          .expect(201)
      ).body as { url: string };
      const response = await read(tokenOf(made.url)).expect(200);
      expect(response.text).toContain('BEGIN:VCALENDAR');
      expect(response.text).not.toContain('closure-');
    });
  });

  describe('imported calendars', () => {
    const importsOf = (where: Scene, label: string) =>
      `${base(where)}/spaces/${where.space[label]}/imports`;

    it('saves a webcal address as https, shows only its host, and refuses it twice', async () => {
      const here = await scene(['A1']);
      const made = (
        await api(owner, 'post', importsOf(here, 'A1'))
          .send({ url: 'webcal://www.Example-Calendar.com/ical/secret-token.ics' })
          .expect(201)
      ).body as Record<string, unknown>;
      expect(made).toMatchObject({
        host: 'www.example-calendar.com',
        syncedAt: null,
        problem: null,
      });
      expect(JSON.stringify(made)).not.toContain('secret-token');
      const [row] = await db
        .select()
        .from(schema.spaceCalendarImports)
        .where(eq(schema.spaceCalendarImports.id, made.id as string));
      // Written as a URL writes itself: the host in lower case, the path as it was.
      // Kept encrypted, bound to its row: the database holds no address in the clear.
      expect(row?.urlEncrypted).not.toContain('secret-token');
      expect(row && addressOf(row)).toBe('https://www.example-calendar.com/ical/secret-token.ics');
      // Bound to its row: copied onto another, it reads as nothing.
      expect(() =>
        crypto.decrypt(row?.urlEncrypted ?? '', calendarUrlContext(randomUUID())),
      ).toThrow();
      const again = (
        await api(owner, 'post', importsOf(here, 'A1'))
          .send({ url: 'https://www.Example-Calendar.com/ical/secret-token.ics' })
          .expect(409)
      ).body as { code: string };
      expect(again.code).toBe('IMPORT_EXISTS');
      const page = OwnerSpaceCalendarSchema.parse(
        (await api(owner, 'get', base(here)).expect(200)).body,
      );
      expect(JSON.stringify(page)).not.toContain('secret-token');
    });

    it('refuses addresses we never fetch', async () => {
      const here = await scene(['A1']);
      for (const url of [
        'http://cal.example.com/a.ics',
        'https://127.0.0.1/a.ics',
        'https://[::1]/a.ics',
        'https://2130706433/a.ics',
        'https://localhost/a.ics',
        'https://intranet/a.ics',
        'https://user:pass@cal.example.com/a.ics',
        'https://cal.example.com:8443/a.ics',
        'file:///etc/passwd',
      ]) {
        const body = (await api(owner, 'post', importsOf(here, 'A1')).send({ url }).expect(400))
          .body as {
          message: string[];
        };
        expect(body.message).toContain('calendarUrlInvalid');
      }
    });

    it(`keeps to ${CALENDAR_SYNC_LIMITS.importsPerSpace} a space`, async () => {
      const here = await scene(['A1']);
      for (let i = 0; i < CALENDAR_SYNC_LIMITS.importsPerSpace; i++) {
        await api(owner, 'post', importsOf(here, 'A1'))
          .send({ url: `https://cal.example.com/${i}.ics` })
          .expect(201);
      }
      const body = (
        await api(owner, 'post', importsOf(here, 'A1'))
          .send({ url: 'https://cal.example.com/x.ics' })
          .expect(409)
      ).body as { code: string };
      expect(body.code).toBe('IMPORT_LIMIT');
    });

    it('fetches on request, but not again within minutes', async () => {
      const here = await scene(['A1']);
      const source = await imported(here, 'A1');
      const path = `${importsOf(here, 'A1')}/${source.id}/sync`;
      const asked = (await api(owner, 'post', path).expect(200)).body as { nextSyncAt: string };
      expect(new Date(asked.nextSyncAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
      await db
        .update(schema.spaceCalendarImports)
        .set({ attemptedAt: new Date() })
        .where(eq(schema.spaceCalendarImports.id, source.id));
      expect(((await api(owner, 'post', path).expect(409)).body as { code: string }).code).toBe(
        'SYNC_TOO_SOON',
      );
      await api(owner, 'post', `${importsOf(here, 'A1')}/${randomUUID()}/sync`).expect(404);
    });

    it('takes its blocks with it when removed', async () => {
      const here = await scene(['A1']);
      const source = await imported(here, 'A1');
      await saveImportedEvents(
        db,
        source.id,
        [{ start: halfHourAfter(600), end: halfHourAfter(700) }],
        false,
      );
      await api(owner, 'delete', `${importsOf(here, 'A1')}/${source.id}`).expect(204);
      const left = await db
        .select()
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.locationId, here.id));
      expect(left).toEqual([]);
      await api(owner, 'delete', `${importsOf(here, 'A1')}/${source.id}`).expect(404);
    });
  });

  describe("the worker's side", () => {
    it('claims what is due once, and gives a dead claim back after its time', async () => {
      const here = await scene(['A1']);
      const source = await imported(here, 'A1');
      await db
        .update(schema.spaceCalendarImports)
        .set({ nextSyncAt: new Date(Date.now() - DAY_MS * 365) })
        .where(eq(schema.spaceCalendarImports.id, source.id));
      const first = await claimDueImports(db, 50);
      const claimed = first.find((one) => one.id === source.id);
      expect(claimed).toMatchObject({ timeZone: ZONE });
      expect(claimed && addressOf(claimed)).toBe(source.url);
      const second = await claimDueImports(db, 50);
      expect(second.find((one) => one.id === source.id)).toBeUndefined();
      const [row] = await db
        .select()
        .from(schema.spaceCalendarImports)
        .where(eq(schema.spaceCalendarImports.id, source.id));
      expect(row?.attemptedAt).not.toBeNull();
      expect(row?.nextSyncAt.getTime()).toBeGreaterThan(Date.now() + 9 * MINUTE_MS);
    });

    it("replaces the calendar's blocks, tells each owner of a stay it meets once, and cancels nothing", async () => {
      const here = await scene(['A1']);
      const coOwner = await person();
      const [profile] = await db
        .insert(schema.ownerProfiles)
        .values({ userId: coOwner.id })
        .returning({ id: schema.ownerProfiles.id });
      await db
        .insert(schema.listingOwners)
        .values({ locationId: here.id, ownerId: profile?.id ?? '', role: 'co_owner', shareBps: 0 });
      const driver = await person();
      const start = halfHourAfter((2 * DAY_MS) / MINUTE_MS);
      const stay = await booking(
        driver,
        here,
        'A1',
        start,
        new Date(start.getTime() + 2 * HOUR_MS),
      );
      const source = await imported(here, 'A1');
      const events = [
        {
          start: new Date(start.getTime() + HOUR_MS),
          end: new Date(start.getTime() + 3 * HOUR_MS),
        },
        {
          start: new Date(start.getTime() + DAY_MS),
          end: new Date(start.getTime() + DAY_MS + HOUR_MS),
        },
      ];
      expect(await saveImportedEvents(db, source.id, events, false)).toEqual({
        conflicts: 1,
        changed: true,
      });
      const [first] = await db
        .select({ id: schema.parkingSpaceBlocks.id })
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.importId, source.id));
      // The same events again: nothing rewritten, nobody told twice.
      expect(await saveImportedEvents(db, source.id, [...events].reverse(), false)).toEqual({
        conflicts: 0,
        changed: false,
      });
      const [again] = await db
        .select({ id: schema.parkingSpaceBlocks.id })
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.importId, source.id));
      expect(again?.id).toBe(first?.id);
      const blocks = await db
        .select()
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.importId, source.id));
      expect(blocks).toHaveLength(2);
      const emails = await db
        .select()
        .from(schema.emailOutbox)
        .where(like(schema.emailOutbox.dedupeKey, `calendar-import:${here.space.A1}:%`));
      expect(emails.map((email) => email.userId).sort()).toEqual([owner.id, coOwner.id].sort());
      expect(emails.every((email) => email.kind === 'calendar-import-conflict')).toBe(true);
      expect(emails[0]?.payload.booking).toMatchObject({ id: stay.id, reference: stay.reference });
      expect(JSON.stringify(emails[0]?.payload)).not.toContain('IKB4321');
      const [still] = await db
        .select()
        .from(schema.bookings)
        .where(eq(schema.bookings.id, stay.id));
      expect(still?.status).toBe('confirmed');
      const [row] = await db
        .select()
        .from(schema.spaceCalendarImports)
        .where(eq(schema.spaceCalendarImports.id, source.id));
      expect(row).toMatchObject({ eventCount: 2, truncated: false, problem: null, failures: 0 });
      expect(row?.syncedAt).not.toBeNull();
      // A later fetch with fewer events: the old blocks go.
      await saveImportedEvents(db, source.id, [], false);
      expect(
        await db
          .select()
          .from(schema.parkingSpaceBlocks)
          .where(eq(schema.parkingSpaceBlocks.importId, source.id)),
      ).toEqual([]);
    });

    it('caps what a calendar brings in, and does nothing for one removed meanwhile', async () => {
      const here = await scene(['A1']);
      const source = await imported(here, 'A1');
      const from = halfHourAfter(60).getTime();
      const many = Array.from({ length: CALENDAR_SYNC_LIMITS.eventsPerImport + 5 }, (_, i) => ({
        start: new Date(from + i * HOUR_MS),
        end: new Date(from + i * HOUR_MS + 30 * MINUTE_MS),
      }));
      await saveImportedEvents(db, source.id, many, false);
      const [row] = await db
        .select()
        .from(schema.spaceCalendarImports)
        .where(eq(schema.spaceCalendarImports.id, source.id));
      expect(row).toMatchObject({
        eventCount: CALENDAR_SYNC_LIMITS.eventsPerImport,
        truncated: true,
      });
      expect(await saveImportedEvents(db, randomUUID(), many, false)).toBeNull();
    });

    it('waits longer after each failure, and keeps the last good blocks', async () => {
      const here = await scene(['A1']);
      const source = await imported(here, 'A1');
      await saveImportedEvents(
        db,
        source.id,
        [{ start: halfHourAfter(600), end: halfHourAfter(700) }],
        false,
      );
      const waits: number[] = [];
      for (let i = 0; i < 6; i++) {
        await markImportFailed(db, source.id, 'timeout');
        const [row] = await db
          .select()
          .from(schema.spaceCalendarImports)
          .where(eq(schema.spaceCalendarImports.id, source.id));
        waits.push(Math.round(((row?.nextSyncAt.getTime() ?? 0) - Date.now()) / MINUTE_MS));
        expect(row?.problem).toBe('timeout');
      }
      expect(waits).toEqual([30, 60, 120, 240, 360, 360]);
      const blocks = await db
        .select()
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.importId, source.id));
      expect(blocks).toHaveLength(1);
    });

    it('sweeps blocks that ended, and only those', async () => {
      const here = await scene(['A1']);
      const spaceId = here.space.A1 ?? '';
      await db.insert(schema.parkingSpaceBlocks).values([
        {
          locationId: here.id,
          spaceId,
          source: 'owner',
          startsAt: halfHourAfter(-5 * 24 * 60),
          endsAt: halfHourAfter(-4 * 24 * 60),
        },
        {
          locationId: here.id,
          spaceId,
          source: 'owner',
          startsAt: halfHourAfter(600),
          endsAt: halfHourAfter(660),
        },
      ]);
      await deleteEndedSpaceBlocks(db, new Date(Date.now() - DAY_MS));
      const left = await db
        .select()
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.spaceId, spaceId));
      expect(left).toHaveLength(1);
    });

    it('holds a block to the database rules', async () => {
      const here = await scene(['A1']);
      const spaceId = here.space.A1 ?? '';
      const source = await imported(here, 'A1');
      const start = halfHourAfter(600);
      const bad = [
        // Ends before it starts.
        { source: 'owner' as const, startsAt: start, endsAt: start },
        // An owner's off the half hour.
        {
          source: 'owner' as const,
          startsAt: new Date(start.getTime() + 60_000),
          endsAt: halfHourAfter(700),
        },
        // An imported one with a note, or with no calendar.
        {
          source: 'import' as const,
          importId: source.id,
          note: 'Guest: Jane',
          startsAt: start,
          endsAt: halfHourAfter(700),
        },
        { source: 'import' as const, startsAt: start, endsAt: halfHourAfter(700) },
      ];
      for (const values of bad) {
        await expect(
          db.insert(schema.parkingSpaceBlocks).values({ locationId: here.id, spaceId, ...values }),
        ).rejects.toThrow();
      }
    });
  });

  /** An instant on the listing's clock: fixed wall times, so no test depends on the hour it runs. */
  const wall = (day: string, time: string) => zonedTimeToUtc(day, time, ZONE) ?? new Date(NaN);
  const ownerBlock = (where: Scene, label: string, startsAt: Date, endsAt: Date) =>
    db.insert(schema.parkingSpaceBlocks).values({
      locationId: where.id,
      spaceId: where.space[label] ?? '',
      source: 'owner',
      startsAt,
      endsAt,
    });

  describe('availability counts blocks', () => {
    const search = async (start: Date, end: Date) => {
      const response = await request(app.getHttpServer())
        .get('/v1/parking/search')
        .query({ ...HERE, start: start.toISOString(), end: end.toISOString() })
        .expect(200);
      return ParkingSearchResponseSchema.parse(response.body).results;
    };

    it('leaves out a listing whose only space is blocked, the gap counted, and has it back after', async () => {
      const here = await scene(['A1']);
      const day = dayAhead(4);
      await ownerBlock(here, 'A1', wall(day, '12:00'), wall(day, '14:00'));
      // Ending as the block starts, its 30-minute gap runs into it.
      const before = await search(wall(day, '10:00'), wall(day, '12:00'));
      expect(before.find((one) => one.slug === here.slug)).toBeUndefined();
      const after = await search(wall(day, '14:30'), wall(day, '16:00'));
      expect(after.find((one) => one.slug === here.slug)).toMatchObject({ freeSpaces: 1 });
    });

    it('counts only the free space of two, and quotes its price, on search and the listing page', async () => {
      const here = await scene(['A1', 'B1']);
      // The blocked space is the cheaper: a query that forgot blocks would quote it.
      await db
        .update(schema.parkingSpaces)
        .set({ hourlyRateMinor: 100 })
        .where(eq(schema.parkingSpaces.id, here.space.A1 ?? ''));
      const day = dayAhead(4);
      await ownerBlock(here, 'A1', wall(day, '09:00'), wall(day, '13:00'));
      const [start, end] = [wall(day, '10:00'), wall(day, '12:00')];
      const found = (await search(start, end)).find((one) => one.slug === here.slug);
      expect(found).toMatchObject({ freeSpaces: 1, total: { amountMinor: 400 } });
      const detail = (
        await request(app.getHttpServer())
          .get(`/v1/parking/${here.slug}`)
          .query({ start: start.toISOString(), end: end.toISOString() })
          .expect(200)
      ).body as { availability: { freeSpaces: number; total: { amountMinor: number } } };
      expect(detail.availability).toMatchObject({ freeSpaces: 1, total: { amountMinor: 400 } });
    });

    it('never moves a driver who found their space occupied into a blocked one; with only that, refunds', async () => {
      const here = await scene(['A1', 'B1', 'C1']);
      const driver = await person();
      const start = new Date(Date.now() - 10 * MINUTE_MS);
      const end = new Date(Date.now() + 2 * HOUR_MS);
      const stay = await booking(driver, here, 'A1', start, end);
      // B1 sorts first among the free ones, so a move that missed blocks would pick it.
      await ownerBlock(here, 'B1', halfHourAfter(-60), halfHourAfter(4 * 60));
      const moved = (await api(driver, 'post', `/bookings/${stay.id}/occupied`).expect(200))
        .body as {
        spaceLabel: string;
      };
      expect(moved.spaceLabel).toBe('C1');

      const tight = await scene(['A1', 'B1']);
      const other = await person();
      const alone = await booking(other, tight, 'A1', start, end);
      await ownerBlock(tight, 'B1', halfHourAfter(-60), halfHourAfter(4 * 60));
      const refunded = (await api(other, 'post', `/bookings/${alone.id}/occupied`).expect(200))
        .body as { status: string };
      expect(refunded.status).toBe('cancelled');
    });
  });

  describe('extending a stay into a block', () => {
    it('refuses the extra time a block meets, the gap counted, and writes no row', async () => {
      const here = await scene(['A1']);
      const driver = await person();
      const end = halfHourAfter(60);
      const parent = await booking(driver, here, 'A1', new Date(Date.now() - 30 * MINUTE_MS), end);
      // 30 more minutes would end at the block; the 30-minute gap after it runs into it.
      await ownerBlock(
        here,
        'A1',
        new Date(end.getTime() + 30 * MINUTE_MS),
        new Date(end.getTime() + 300 * MINUTE_MS),
      );
      const offer = (await api(driver, 'get', `/bookings/${parent.id}/extension`).expect(200))
        .body as {
        options: { minutes: number; unavailable: string | null }[];
      };
      expect(offer.options.every((one) => one.unavailable === 'taken')).toBe(true);
      const body = (
        await api(driver, 'post', `/bookings/${parent.id}/extension`)
          .send({ minutes: 30 })
          .expect(409)
      ).body as { code: string };
      expect(body.code).toBe('SPACE_TAKEN');
      const rows = await db
        .select()
        .from(schema.bookings)
        .where(eq(schema.bookings.continuesBookingId, parent.id));
      expect(rows).toEqual([]);
    });

    it('offers nothing when an imported block already covers where the stay ends', async () => {
      const here = await scene(['A1'], { gap: 0 });
      const driver = await person();
      const end = halfHourAfter(60);
      const parent = await booking(driver, here, 'A1', new Date(Date.now() - 30 * MINUTE_MS), end, {
        gapMinutes: 0,
      });
      const source = await imported(here, 'A1');
      await saveImportedEvents(
        db,
        source.id,
        [{ start: new Date(end.getTime() - HOUR_MS), end: new Date(end.getTime() + 5 * HOUR_MS) }],
        false,
      );
      const offer = (await api(driver, 'get', `/bookings/${parent.id}/extension`).expect(200))
        .body as {
        options: { unavailable: string | null }[];
      };
      expect(offer.options.map((one) => one.unavailable)).toEqual([
        'taken',
        'taken',
        'taken',
        'taken',
      ]);
    });
  });

  describe('at once', () => {
    it('never lets a block and a hold for the same time both through', async () => {
      const driver = await person();
      for (let round = 0; round < 8; round++) {
        const here = await scene(['A1']);
        const day = dayAhead(6);
        const [start, end] = [wall(day, '10:00'), wall(day, '12:00')];
        const [blocked, held] = await Promise.all([
          api(owner, 'post', blocksOf(here, 'A1')).send(blockInput(day, '10:00', day, '12:00')),
          api(driver, 'post', '/bookings').send({
            listing: here.slug,
            spaceId: here.space.A1,
            start: start.toISOString(),
            end: end.toISOString(),
          }),
        ]);
        expect([blocked.status, held.status].sort()).toEqual([201, 409].sort());
      }
    });

    it('lets one of two overlapping blocks through', async () => {
      const here = await scene(['A1']);
      const day = dayAhead(6);
      const answers = await Promise.all([
        api(owner, 'post', blocksOf(here, 'A1')).send(blockInput(day, '10:00', day, '12:00')),
        api(owner, 'post', blocksOf(here, 'A1')).send(blockInput(day, '11:00', day, '13:00')),
      ]);
      expect(answers.map((one) => one.status).sort()).toEqual([201, 409]);
      expect(answers.find((one) => one.status === 409)?.body).toMatchObject({
        code: 'BLOCK_OVERLAP',
      });
    });
  });

  describe('who may, further', () => {
    it('needs an account for every route', async () => {
      const here = await scene(['A1']);
      const id = randomUUID();
      const spacePath = `${base(here)}/spaces/${here.space.A1}`;
      const calls: ['get' | 'post' | 'delete', string][] = [
        ['get', base(here)],
        ['post', `${spacePath}/blocks`],
        ['delete', `${spacePath}/blocks/${id}`],
        ['post', `${spacePath}/feed`],
        ['delete', `${spacePath}/feed`],
        ['post', `${spacePath}/imports`],
        ['delete', `${spacePath}/imports/${id}`],
        ['post', `${spacePath}/imports/${id}/sync`],
      ];
      for (const [method, path] of calls) await api(null, method, path).send({}).expect(401);
    });

    it("can't touch another listing's block, feed or calendar with their real ids", async () => {
      const here = await scene(['A1']);
      const stranger = await person();
      const block = (
        await api(owner, 'post', blocksOf(here, 'A1'))
          .send(blockInput(dayAhead(3), '10:00', dayAhead(3), '11:00'))
          .expect(201)
      ).body as { id: string };
      const source = await imported(here, 'A1');
      const spacePath = `${base(here)}/spaces/${here.space.A1}`;
      await api(owner, 'post', `${spacePath}/feed`).send({ locale: 'en' }).expect(201);
      await api(stranger, 'delete', `${spacePath}/blocks/${block.id}`).expect(404);
      await api(stranger, 'delete', `${spacePath}/feed`).expect(404);
      await api(stranger, 'delete', `${spacePath}/imports/${source.id}`).expect(404);
      await api(stranger, 'post', `${spacePath}/imports/${source.id}/sync`).expect(404);
      expect(
        await db
          .select()
          .from(schema.parkingSpaceBlocks)
          .where(eq(schema.parkingSpaceBlocks.id, block.id)),
      ).toHaveLength(1);
      expect(
        await db
          .select()
          .from(schema.spaceCalendarImports)
          .where(eq(schema.spaceCalendarImports.id, source.id)),
      ).toHaveLength(1);
      const feeds = await db
        .select()
        .from(schema.spaceCalendarFeeds)
        .where(eq(schema.spaceCalendarFeeds.spaceId, here.space.A1 ?? ''));
      expect(feeds).toHaveLength(1);
    });

    it("lets a co-owner do it, keeps each person's feed their own, and ends it when they leave", async () => {
      const here = await scene(['A1']);
      const coOwner = await person();
      const [profile] = await db
        .insert(schema.ownerProfiles)
        .values({ userId: coOwner.id })
        .returning({ id: schema.ownerProfiles.id });
      await db
        .insert(schema.listingOwners)
        .values({ locationId: here.id, ownerId: profile?.id ?? '', role: 'co_owner', shareBps: 0 });
      const feedPath = `${base(here)}/spaces/${here.space.A1}/feed`;
      const theirs = (await api(coOwner, 'post', feedPath).send({ locale: 'en' }).expect(201))
        .body as { url: string };
      const read = (url: string) =>
        request(app.getHttpServer()).get(`/v1/calendar/feeds/${url.split('/').pop()}`);
      // The owner's new address leaves the co-owner's working.
      await api(owner, 'post', feedPath).send({ locale: 'en' }).expect(201);
      await read(theirs.url).expect(200);
      await api(coOwner, 'post', blocksOf(here, 'A1'))
        .send(blockInput(dayAhead(3), '10:00', dayAhead(3), '11:00'))
        .expect(201);
      // Removed by the primary: their address goes with them, so an invitation back can't wake it.
      await api(owner, 'delete', `/owner/listings/${here.id}/owners/${profile?.id}`).expect(200);
      await read(theirs.url).expect(404);
      const left = await db
        .select()
        .from(schema.spaceCalendarFeeds)
        .where(eq(schema.spaceCalendarFeeds.userId, coOwner.id));
      expect(left).toEqual([]);
    });

    it("ends a manager's feed when they are taken off, or leave", async () => {
      const here = await scene(['A1']);
      const feedPath = `${base(here)}/spaces/${here.space.A1}/feed`;
      for (const how of ['removed', 'left'] as const) {
        const manager = await person();
        const [row] = await db
          .insert(schema.listingManagers)
          .values({ locationId: here.id, userId: manager.id })
          .returning({ id: schema.listingManagers.id });
        await api(manager, 'post', feedPath).send({ locale: 'en' }).expect(201);
        if (how === 'removed')
          await api(owner, 'delete', `/owner/listings/${here.id}/managers/${row?.id}`).expect(200);
        else
          await api(manager, 'post', `/owner/listings/${here.id}/leave`)
            .send({})
            .expect((res) => expect([200, 204]).toContain(res.status));
        const left = await db
          .select()
          .from(schema.spaceCalendarFeeds)
          .where(eq(schema.spaceCalendarFeeds.userId, manager.id));
        expect(left).toEqual([]);
      }
    });
  });

  describe('the feed, further', () => {
    const tokenOf = (url: string) =>
      /\/calendar\/feeds\/([A-Za-z0-9_-]{43})\.ics$/.exec(url)?.[1] ?? '';

    it('leaves out holds, other spaces, part-day closures and what is too far either way', async () => {
      const here = await scene(['A1', 'B1']);
      const driver = await person();
      const soon = halfHourAfter(3 * 24 * 60);
      const held = await booking(driver, here, 'A1', soon, new Date(soon.getTime() + HOUR_MS), {
        status: 'held',
        confirmedAt: null,
      });
      const old = await booking(
        driver,
        here,
        'A1',
        halfHourAfter(-31 * 24 * 60),
        halfHourAfter(-31 * 24 * 60 + 60),
      );
      const far = await booking(
        driver,
        here,
        'A1',
        halfHourAfter(401 * 24 * 60),
        halfHourAfter(401 * 24 * 60 + 60),
      );
      const [blockB] = await ownerBlock(
        here,
        'B1',
        halfHourAfter(600),
        halfHourAfter(660),
      ).returning();
      const [part] = await db
        .insert(schema.parkingHoursExceptions)
        .values({
          locationId: here.id,
          startsOn: dayAhead(9),
          endsOn: dayAhead(9),
          opensMinute: 600,
          closesMinute: 720,
        })
        .returning();
      const made = await api(owner, 'post', `${base(here)}/spaces/${here.space.A1}/feed`)
        .send({ locale: 'en' })
        .expect(201);
      expect(made.headers['cache-control']).toContain('no-store');
      const response = await request(app.getHttpServer())
        .get(`/v1/calendar/feeds/${tokenOf((made.body as { url: string }).url)}.ics`)
        .expect(200);
      expect(response.headers['x-robots-tag']).toBe('noindex');
      expect(response.headers['set-cookie']).toBeUndefined();
      const text = unfoldIcs(response.text);
      for (const [kind, id] of [
        ['booking', held.id],
        ['booking', old.id],
        ['booking', far.id],
        ['block', blockB?.id ?? ''],
        ['closure', part?.id ?? ''],
      ] as const) {
        expect(text).not.toContain(feedUid(kind, id));
      }
      expect(text).not.toContain('BEGIN:VEVENT');
    });

    it('shares nothing from a space taken out of use, and its feed can still be stopped', async () => {
      const here = await scene(['A1']);
      const spacePath = `${base(here)}/spaces/${here.space.A1}`;
      const made = (
        await api(owner, 'post', `${spacePath}/feed`).send({ locale: 'en' }).expect(201)
      ).body as { url: string };
      await db
        .update(schema.parkingSpaces)
        .set({ isActive: false })
        .where(eq(schema.parkingSpaces.id, here.space.A1 ?? ''));
      await request(app.getHttpServer())
        .get(`/v1/calendar/feeds/${tokenOf(made.url)}.ics`)
        .expect(404);
      await api(owner, 'delete', `${spacePath}/feed`).expect(204);
      const left = await db
        .select()
        .from(schema.spaceCalendarFeeds)
        .where(eq(schema.spaceCalendarFeeds.spaceId, here.space.A1 ?? ''));
      expect(left).toEqual([]);
    });

    it(`answers one address ${FEED_READS_PER_MINUTE} times a minute`, async () => {
      const here = await scene(['A1']);
      const made = (
        await api(owner, 'post', `${base(here)}/spaces/${here.space.A1}/feed`)
          .send({ locale: 'en' })
          .expect(201)
      ).body as { url: string };
      const path = `/v1/calendar/feeds/${tokenOf(made.url)}.ics`;
      for (let i = 0; i < FEED_READS_PER_MINUTE; i++)
        await request(app.getHttpServer()).get(path).expect(200);
      await request(app.getHttpServer()).get(path).expect(429);
    });
  });

  describe('imports, further', () => {
    it('normalises an address written in capitals', async () => {
      const here = await scene(['A1']);
      const made = (
        await api(owner, 'post', `${base(here)}/spaces/${here.space.A1}/imports`)
          .send({ url: 'HTTPS://CAL.Example.COM./Ical/A.ics' })
          .expect(201)
      ).body as { id: string; host: string };
      expect(made.host).toBe('cal.example.com');
      const [row] = await db
        .select()
        .from(schema.spaceCalendarImports)
        .where(eq(schema.spaceCalendarImports.id, made.id));
      expect(row && addressOf(row)).toBe('https://cal.example.com./Ical/A.ics');
    });

    it('refuses an address ending in a dot that names a local host', async () => {
      const here = await scene(['A1']);
      await api(owner, 'post', `${base(here)}/spaces/${here.space.A1}/imports`)
        .send({ url: 'https://localhost./a.ics' })
        .expect(400);
    });

    it(`keeps one account to ${CALENDAR_SYNC_LIMITS.importsPerAccount} calendars over its listings`, async () => {
      const lister = await person();
      const [profile] = await db
        .insert(schema.ownerProfiles)
        .values({ userId: lister.id })
        .returning({ id: schema.ownerProfiles.id });
      const here = await scene(['A1', 'B1']);
      await db
        .insert(schema.listingOwners)
        .values({ locationId: here.id, ownerId: profile?.id ?? '', role: 'co_owner', shareBps: 0 });
      await db.insert(schema.spaceCalendarImports).values(
        Array.from({ length: CALENDAR_SYNC_LIMITS.importsPerAccount }, (_, i) => ({
          locationId: here.id,
          spaceId: here.space.A1 ?? '',
          urlEncrypted: 'v1.x.x.x',
          urlHash: crypto.hash(
            `https://cal.example.com/${tag}-${i}.ics`,
            calendarUrlHashContext(here.space.A1 ?? ''),
          ),
          host: 'cal.example.com',
          createdBy: lister.id,
        })),
      );
      const body = (
        await api(lister, 'post', `${base(here)}/spaces/${here.space.B1}/imports`)
          .send({ url: 'https://cal.example.com/one-more.ics' })
          .expect(409)
      ).body as { code: string };
      expect(body.code).toBe('IMPORT_ACCOUNT_LIMIT');
    });

    it('fetches only for what can be booked: no draft, no space out of use, no suspended owner', async () => {
      const due = async (where: Scene) => {
        const source = await imported(where, 'A1');
        await db
          .update(schema.spaceCalendarImports)
          .set({ nextSyncAt: new Date(Date.now() - 400 * DAY_MS) })
          .where(eq(schema.spaceCalendarImports.id, source.id));
        return source.id;
      };
      const draft = await scene(['A1']);
      await db
        .update(schema.parkingLocations)
        .set({ status: 'draft' })
        .where(eq(schema.parkingLocations.id, draft.id));
      const idle = await scene(['A1']);
      await db
        .update(schema.parkingSpaces)
        .set({ isActive: false })
        .where(eq(schema.parkingSpaces.id, idle.space.A1 ?? ''));
      const live = await scene(['A1']);
      const ids = { draft: await due(draft), idle: await due(idle), live: await due(live) };
      const claimed = (await claimDueImports(db, 500)).map((one) => one.id);
      expect(claimed).toContain(ids.live);
      expect(claimed).not.toContain(ids.draft);
      expect(claimed).not.toContain(ids.idle);
      // Its owner suspended: waits too.
      const again = await scene(['A1']);
      const waiting = await due(again);
      await db
        .update(schema.users)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.users.id, owner.id));
      try {
        expect((await claimDueImports(db, 500)).map((one) => one.id)).not.toContain(waiting);
      } finally {
        await db
          .update(schema.users)
          .set({ suspendedAt: null })
          .where(eq(schema.users.id, owner.id));
      }
    });

    it('lets imported events overlap each other and the owner’s blocks', async () => {
      const here = await scene(['A1']);
      await ownerBlock(here, 'A1', halfHourAfter(600), halfHourAfter(720));
      const source = await imported(here, 'A1');
      await saveImportedEvents(
        db,
        source.id,
        [
          { start: halfHourAfter(600), end: halfHourAfter(700) },
          { start: halfHourAfter(650), end: halfHourAfter(800) },
        ],
        false,
      );
      const blocks = await db
        .select()
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.spaceId, here.space.A1 ?? ''));
      expect(blocks).toHaveLength(3);
    });

    it('tells nobody of a hold or a stay over, and tells managers nothing', async () => {
      const here = await scene(['A1']);
      const manager = await person();
      await db.insert(schema.listingManagers).values({ locationId: here.id, userId: manager.id });
      const driver = await person();
      const soon = halfHourAfter(2 * 24 * 60);
      await booking(driver, here, 'A1', soon, new Date(soon.getTime() + HOUR_MS), {
        status: 'held',
        confirmedAt: null,
      });
      await booking(driver, here, 'A1', halfHourAfter(-300), halfHourAfter(-240));
      const confirmed = await booking(
        driver,
        here,
        'A1',
        new Date(soon.getTime() + 2 * HOUR_MS),
        new Date(soon.getTime() + 3 * HOUR_MS),
      );
      const source = await imported(here, 'A1');
      expect(
        await saveImportedEvents(
          db,
          source.id,
          [{ start: halfHourAfter(-360), end: new Date(soon.getTime() + 4 * HOUR_MS) }],
          false,
        ),
      ).toEqual({ conflicts: 1, changed: true });
      const emails = await db
        .select()
        .from(schema.emailOutbox)
        .where(like(schema.emailOutbox.dedupeKey, `calendar-import:${here.space.A1}:%`));
      expect(emails.map((one) => [one.userId, one.payload.booking?.id])).toEqual([
        [owner.id, confirmed.id],
      ]);
    });
  });

  describe('clock changes in Athens', () => {
    /** The last Sunday of a month, ahead. */
    const lastSunday = (month: number) => {
      const now = new Date();
      for (const year of [now.getUTCFullYear(), now.getUTCFullYear() + 1]) {
        const last = new Date(Date.UTC(year, month, 0));
        last.setUTCDate(last.getUTCDate() - last.getUTCDay());
        const day = last.toISOString().slice(0, 10);
        if (day > dayAhead(1)) return day;
      }
      return '';
    };

    it('refuses a block that the spring-forward gap folds to nothing, and saves nothing', async () => {
      const here = await scene(['A1']);
      const day = lastSunday(3);
      await api(owner, 'post', blocksOf(here, 'A1'))
        .send(blockInput(day, '03:00', day, '04:00'))
        .expect(409);
      const rows = await db
        .select()
        .from(schema.parkingSpaceBlocks)
        .where(eq(schema.parkingSpaceBlocks.locationId, here.id));
      expect(rows).toEqual([]);
    });

    it('keeps a block across the autumn change at its wall times: 25 hours from one midnight to the next', async () => {
      const here = await scene(['A1']);
      const day = lastSunday(10);
      const made = (
        await api(owner, 'post', blocksOf(here, 'A1'))
          .send(blockInput(day, '00:00', addDays(day, 1), '00:00'))
          .expect(201)
      ).body as { start: string; end: string };
      expect((new Date(made.end).getTime() - new Date(made.start).getTime()) / HOUR_MS).toBe(25);
    });
  });

  describe('the database', () => {
    it('keeps the owner-only overlap rule and the index availability reads', async () => {
      const { rows } = await db.execute<{ def: string }>(sql`
        select pg_get_constraintdef(oid) as def from pg_constraint
        where conname = 'parking_space_blocks_owner_no_overlap'`);
      expect(rows[0]?.def).toMatch(
        /tstzrange\(starts_at, ends_at, '\[\)'::text\) WITH &&\) WHERE \(\(source = 'owner'::text\)\)/,
      );
      const index = await db.execute<{ def: string }>(sql`
        select indexdef as def from pg_indexes where indexname = 'parking_space_blocks_taken_idx'`);
      // `meetsBlock` (availability.ts) writes the same expression, or the index serves nothing.
      expect(index.rows[0]?.def).toContain(
        `gist (location_id, tstzrange(starts_at, ends_at, '[)'::text))`,
      );
    });
  });
});
