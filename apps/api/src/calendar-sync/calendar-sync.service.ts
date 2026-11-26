import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  addDays,
  asHttpsCalendarUrl,
  BLOCKING_STATUSES,
  CALENDAR_IMPORT_RETRY_MINUTES,
  CALENDAR_SYNC_LIMITS,
  type CalendarImport,
  type CalendarImportInput,
  type IcsEvent,
  LAPSING_STATUSES,
  type Locale,
  type OwnerSpaceCalendar,
  OwnerSpaceCalendarSchema,
  SPACE_BLOCKS_SHOWN,
  type SpaceBlock,
  type SpaceBlockInput,
  SpaceBlockSchema,
  type SpaceCalendarFeedCreated,
  SpaceCalendarFeedCreatedSchema,
  writeIcs,
  zonedParts,
  zonedTimeToUtc,
} from '@parkfairy/contracts';
import {
  calendarUrlContext,
  calendarUrlHashContext,
  type Database,
  type FieldCrypto,
  runsListing,
  schema,
} from '@parkfairy/database';
import { and, asc, eq, gt, sql } from 'drizzle-orm';

import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DB } from '../database/database.module.js';
import { conflict, listingNotFound } from '../owner/owner.errors.js';
import { CALENDAR_CRYPTO } from './calendar-crypto.provider.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const listing = schema.parkingLocations;
const space = schema.parkingSpaces;
const block = schema.parkingSpaceBlocks;
const feed = schema.spaceCalendarFeeds;
const imported = schema.spaceCalendarImports;
const exception = schema.parkingHoursExceptions;
const users = schema.users;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 32 random bytes, base64url: what a feed's address carries. */
export const FEED_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const DAY_MS = 24 * 60 * 60_000;
/** A feed reaches this far back and ahead: what another calendar can still use. */
const FEED_BACK_DAYS = 30;
const FEED_AHEAD_DAYS = 400;
/** A feed's events at most, nearest first: a year of a busy space is far under it. */
export const FEED_EVENTS_MAX = 2000;

/** `'a', 'b'` for a SQL `in (…)`, from trusted constants (never user input). */
const sqlList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** A feed's titles, in its own language; a calendar shows them beside the person's own events. */
const FEED_TEXT: Record<
  Locale,
  {
    name: (label: string, listing: string | null) => string;
    booked: string;
    blocked: string;
    closed: string;
  }
> = {
  // The listing's name too, or two listings' K1 would be two calendars of the same name.
  en: {
    name: (label, listing) => `Parkfairy: ${listing ? `${listing}, ` : ''}space ${label}`,
    booked: 'Booked',
    blocked: 'Not available',
    closed: 'Closed',
  },
  el: {
    name: (label, listing) => `Parkfairy: ${listing ? `${listing}, ` : ''}θέση ${label}`,
    booked: 'Κράτηση',
    blocked: 'Μη διαθέσιμη',
    closed: 'Κλειστά',
  },
};

export const hashFeedToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * An event's UID in a feed: stable for the row (so a calendar updates it rather than adding
 * another), but not our id, which has no business in third parties' calendars (security review).
 */
export const feedUid = (kind: 'booking' | 'block' | 'closure', id: string) =>
  `${kind}-${createHash('sha256').update(`feed-uid:${kind}:${id}`).digest('hex').slice(0, 32)}@parkfairy`;

function notFound(code: 'SPACE_NOT_FOUND' | 'BLOCK_NOT_FOUND' | 'IMPORT_NOT_FOUND') {
  return new NotFoundException({ statusCode: 404, error: 'Not Found', message: code, code });
}

function violates(error: unknown, code: string, constraint: string): boolean {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const { code: actual, constraint: name } = cause as { code?: string; constraint?: string };
  return actual === code && name === constraint;
}

/**
 * Calendar sync (5A.7): one space's blocks, feed and imported calendars, for whoever runs the listing
 * (an owner, a co-owner or a manager, #69). Every call starts from the session's user; another
 * listing, or a space that isn't this listing's, is the same 404 as one that doesn't exist.
 *
 * Writes that change what a space can be booked for take the listing's row `FOR NO KEY UPDATE`,
 * which a hold's and a confirmation's `FOR SHARE` waits on, so a block and a booking can't be written
 * over one another. The role is read again under that lock.
 */
@Injectable()
export class CalendarSyncService {
  private readonly logger = new Logger(CalendarSyncService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Pick<Env, 'BETTER_AUTH_URL'>,
    @Inject(CALENDAR_CRYPTO) private readonly crypto: FieldCrypto,
  ) {}

  /** The listing, if this user runs it. */
  private async run(db: Database | Transaction, userId: string, id: string, lock = false) {
    if (!UUID.test(id)) throw listingNotFound();
    const query = db
      .select({
        id: listing.id,
        timeZone: listing.timeZone,
        name: listing.name,
        contentLocale: listing.contentLocale,
      })
      .from(listing)
      .where(and(eq(listing.id, id), runsListing(userId)));
    const [row] = lock ? await query.for('no key update') : await query;
    if (!row) throw listingNotFound();
    return row;
  }

  /**
   * One of the listing's spaces, in use unless `anyState`: what is taken away (a feed, a calendar)
   * can be from a space taken out of use too, or it could never be revoked (security review).
   */
  private async spaceOf(
    db: Database | Transaction,
    locationId: string,
    spaceId: string,
    { anyState = false }: { anyState?: boolean } = {},
  ) {
    if (!UUID.test(spaceId)) throw notFound('SPACE_NOT_FOUND');
    const [row] = await db
      .select({ id: space.id, label: space.label })
      .from(space)
      .where(
        and(
          eq(space.id, spaceId),
          eq(space.locationId, locationId),
          anyState ? undefined : sql`${space.isActive}`,
        ),
      );
    if (!row) throw notFound('SPACE_NOT_FOUND');
    return row;
  }

  /** The page: the listing's spaces, and one space's blocks, feed and imports. */
  async page(userId: string, id: string, spaceId?: string): Promise<OwnerSpaceCalendar> {
    const row = await this.run(this.db, userId, id);
    const spaces = await this.db
      .select({ id: space.id, label: space.label })
      .from(space)
      .where(and(eq(space.locationId, row.id), sql`${space.isActive}`))
      .orderBy(asc(space.label));
    // An unknown or another listing's space shows the first, as a link edited by hand would want.
    const shown = spaces.find((one) => one.id === spaceId) ?? spaces[0];
    if (!shown) return OwnerSpaceCalendarSchema.parse({ ...row, spaces, space: null });
    const [blocks, [own], imports] = await Promise.all([
      this.db
        .select()
        .from(block)
        .where(and(eq(block.spaceId, shown.id), gt(block.endsAt, sql`now()`)))
        .orderBy(asc(block.startsAt), asc(block.id))
        .limit(SPACE_BLOCKS_SHOWN + 1),
      this.db
        .select({ createdAt: feed.createdAt, lastFetchedAt: feed.lastFetchedAt })
        .from(feed)
        .where(and(eq(feed.spaceId, shown.id), eq(feed.userId, userId))),
      this.db
        .select()
        .from(imported)
        .where(eq(imported.spaceId, shown.id))
        .orderBy(asc(imported.createdAt)),
    ]);
    return OwnerSpaceCalendarSchema.parse({
      ...row,
      spaces,
      space: {
        ...shown,
        blocks: blocks.slice(0, SPACE_BLOCKS_SHOWN).map(blockView),
        truncated: blocks.length > SPACE_BLOCKS_SHOWN,
        feed: own
          ? {
              createdAt: own.createdAt.toISOString(),
              lastFetchedAt: own.lastFetchedAt?.toISOString() ?? null,
            }
          : null,
        imports: imports.map(importView),
      },
    });
  }

  /**
   * Blocks a space for a while. Refused while a booking or a running hold meets it, the owner's gap
   * after it counted (#27: cancel it first), and over another of the owner's blocks.
   */
  async addBlock(
    userId: string,
    id: string,
    spaceId: string,
    input: SpaceBlockInput,
  ): Promise<SpaceBlock> {
    try {
      return await this.db.transaction(async (tx) => {
        const row = await this.run(tx, userId, id, true);
        const spot = await this.spaceOf(tx, row.id, spaceId);
        const start = zonedTimeToUtc(input.startDate, input.startTime, row.timeZone);
        const end = zonedTimeToUtc(input.endDate, input.endTime, row.timeZone);
        // The contract checked both are real; a clock change can still fold the end onto the start.
        if (!start || !end || end <= start) throw conflict('BLOCK_IN_PAST');
        if (end <= new Date()) throw conflict('BLOCK_IN_PAST');
        // Ended blocks are never shown again: they go, so the limit counts what is ahead.
        await tx
          .delete(block)
          .where(
            and(
              eq(block.spaceId, spot.id),
              eq(block.source, 'owner'),
              sql`${block.endsAt} <= now()`,
            ),
          );
        const [{ count = 0 } = {}] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(block)
          .where(and(eq(block.spaceId, spot.id), eq(block.source, 'owner')));
        if (count >= CALENDAR_SYNC_LIMITS.blocksPerSpace) throw conflict('BLOCK_LIMIT');
        const { rows } = await tx.execute<{ count: number }>(sql`
          select count(*)::int as count from ${schema.bookings} b
          where b.space_id = ${spot.id}
            and b.status in (${sqlList(BLOCKING_STATUSES)})
            and (b.status not in (${sqlList(LAPSING_STATUSES)}) or b.hold_expires_at > now())
            and tstzrange(b.starts_at, b.blocked_until, '[)')
              && tstzrange(${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, '[)')`);
        const booked = rows[0]?.count ?? 0;
        if (booked > 0) throw conflict('SPACE_BOOKED', { bookings: booked });
        const [made] = await tx
          .insert(block)
          .values({
            locationId: row.id,
            spaceId: spot.id,
            source: 'owner',
            startsAt: start,
            endsAt: end,
            note: input.note || null,
            createdBy: userId,
          })
          .returning();
        if (!made) throw new Error('Block not inserted');
        return SpaceBlockSchema.parse(blockView(made));
      });
    } catch (error) {
      if (violates(error, '23P01', 'parking_space_blocks_owner_no_overlap')) {
        throw conflict('BLOCK_OVERLAP');
      }
      throw error;
    }
  }

  /** Takes an owner's block away; an imported one goes only with its calendar. */
  async removeBlock(userId: string, id: string, spaceId: string, blockId: string): Promise<void> {
    if (!UUID.test(spaceId) || !UUID.test(blockId)) throw notFound('BLOCK_NOT_FOUND');
    const row = await this.run(this.db, userId, id);
    const removed = await this.db
      .delete(block)
      .where(
        and(
          eq(block.id, blockId),
          eq(block.locationId, row.id),
          eq(block.spaceId, spaceId),
          eq(block.source, 'owner'),
        ),
      )
      .returning({ id: block.id });
    if (removed.length === 0) throw notFound('BLOCK_NOT_FOUND');
  }

  /**
   * A new feed for this person and space, replacing their last (whose address then stops). The
   * address is answered this once: only its hash is kept.
   */
  async createFeed(
    userId: string,
    id: string,
    spaceId: string,
    locale: Locale,
  ): Promise<SpaceCalendarFeedCreated> {
    const row = await this.run(this.db, userId, id);
    const spot = await this.spaceOf(this.db, row.id, spaceId);
    const token = randomBytes(32).toString('base64url');
    await this.db
      .insert(feed)
      .values({ spaceId: spot.id, userId, tokenHash: hashFeedToken(token), locale })
      .onConflictDoUpdate({
        target: [feed.spaceId, feed.userId],
        set: {
          tokenHash: hashFeedToken(token),
          locale,
          createdAt: sql`now()`,
          lastFetchedAt: null,
        },
      });
    return SpaceCalendarFeedCreatedSchema.parse({
      url: `${this.env.BETTER_AUTH_URL}/api/v1/calendar/feeds/${token}.ics`,
    });
  }

  async removeFeed(userId: string, id: string, spaceId: string): Promise<void> {
    const row = await this.run(this.db, userId, id);
    const spot = await this.spaceOf(this.db, row.id, spaceId, { anyState: true });
    await this.db.delete(feed).where(and(eq(feed.spaceId, spot.id), eq(feed.userId, userId)));
  }

  /** Brings another platform's calendar in for the space; the worker fetches it at once. */
  async addImport(
    userId: string,
    id: string,
    spaceId: string,
    input: CalendarImportInput,
  ): Promise<CalendarImport> {
    const url = asHttpsCalendarUrl(input.url);
    try {
      return await this.db.transaction(async (tx) => {
        const row = await this.run(tx, userId, id, true);
        const spot = await this.spaceOf(tx, row.id, spaceId);
        const [{ count = 0 } = {}] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(imported)
          .where(eq(imported.spaceId, spot.id));
        if (count >= CALENDAR_SYNC_LIMITS.importsPerSpace) throw conflict('IMPORT_LIMIT');
        const [{ mine = 0 } = {}] = await tx
          .select({ mine: sql<number>`count(*)::int` })
          .from(imported)
          .where(eq(imported.createdBy, userId));
        if (mine >= CALENDAR_SYNC_LIMITS.importsPerAccount) throw conflict('IMPORT_ACCOUNT_LIMIT');
        // As a URL writes itself (`HTTPS://Cal.Example.com` → `https://cal.example.com`), so the
        // one-per-space index sees one form (security review).
        const parsed = new URL(url);
        // The id first: the address is encrypted bound to its own row, so a copied cell reads nowhere.
        const importId = randomUUID();
        const [made] = await tx
          .insert(imported)
          .values({
            id: importId,
            locationId: row.id,
            spaceId: spot.id,
            urlEncrypted: this.crypto.encrypt(parsed.href, calendarUrlContext(importId)),
            urlHash: this.crypto.hash(parsed.href, calendarUrlHashContext(spot.id)),
            host: parsed.hostname.replace(/\.$/, ''),
            createdBy: userId,
          })
          .returning();
        if (!made) throw new Error('Import not inserted');
        return importView(made);
      });
    } catch (error) {
      if (violates(error, '23505', 'space_calendar_imports_space_url_idx')) {
        throw conflict('IMPORT_EXISTS');
      }
      throw error;
    }
  }

  /** Stops importing it; its blocks go with it (the cascade), under the listing's lock. */
  async removeImport(userId: string, id: string, spaceId: string, importId: string): Promise<void> {
    if (!UUID.test(spaceId) || !UUID.test(importId)) throw notFound('IMPORT_NOT_FOUND');
    await this.db.transaction(async (tx) => {
      const row = await this.run(tx, userId, id, true);
      const removed = await tx
        .delete(imported)
        .where(
          and(
            eq(imported.id, importId),
            eq(imported.locationId, row.id),
            eq(imported.spaceId, spaceId),
          ),
        )
        .returning({ id: imported.id });
      if (removed.length === 0) throw notFound('IMPORT_NOT_FOUND');
    });
  }

  /** Asks the worker to fetch it now, unless a fetch began a few minutes ago. */
  async syncImport(
    userId: string,
    id: string,
    spaceId: string,
    importId: string,
  ): Promise<CalendarImport> {
    if (!UUID.test(spaceId) || !UUID.test(importId)) throw notFound('IMPORT_NOT_FOUND');
    const row = await this.run(this.db, userId, id);
    const mine = and(
      eq(imported.id, importId),
      eq(imported.locationId, row.id),
      eq(imported.spaceId, spaceId),
    );
    const [due] = await this.db
      .update(imported)
      .set({ nextSyncAt: sql`now()` })
      .where(
        and(
          mine,
          sql`(${imported.attemptedAt} is null or ${imported.attemptedAt} < now() - make_interval(mins => ${CALENDAR_IMPORT_RETRY_MINUTES}))`,
        ),
      )
      .returning();
    if (due) return importView(due);
    const [exists] = await this.db.select({ id: imported.id }).from(imported).where(mine);
    if (!exists) throw notFound('IMPORT_NOT_FOUND');
    throw conflict('SYNC_TOO_SOON');
  }

  /**
   * A space's feed, read by whoever has the address: its bookings that stand, its owner's blocks
   * and the listing's whole-day closures, with no driver's name, plate or reference and no owner's
   * note. Imported blocks are left out, or two platforms importing each other would keep an event
   * alive for ever. Null for an address that isn't one, was replaced, or belongs to someone who no
   * longer runs the listing or was suspended: all the same 404.
   */
  async feed(token: string): Promise<string | null> {
    if (!FEED_TOKEN.test(token)) return null;
    const [found] = await this.db
      .select({
        id: feed.id,
        locale: feed.locale,
        lastFetchedAt: feed.lastFetchedAt,
        spaceId: space.id,
        label: space.label,
        locationId: listing.id,
        timeZone: listing.timeZone,
        listingName: listing.name,
      })
      .from(feed)
      .innerJoin(space, eq(space.id, feed.spaceId))
      .innerJoin(listing, eq(listing.id, space.locationId))
      .innerJoin(users, eq(users.id, feed.userId))
      .where(
        and(
          eq(feed.tokenHash, hashFeedToken(token)),
          // A space taken out of use shares nothing more (and its feed can still be revoked).
          sql`${space.isActive}`,
          sql`${users.suspendedAt} is null`,
          // The role, at every fetch: someone removed from the listing reads nothing more.
          sql`${listing.id} in (select lo.location_id from listing_owners lo
            join owner_profiles lop on lop.id = lo.owner_id where lop.user_id = ${feed.userId}
            union all select lm.location_id from listing_managers lm where lm.user_id = ${feed.userId})`,
        ),
      );
    if (!found) return null;
    const now = Date.now();
    const from = new Date(now - FEED_BACK_DAYS * DAY_MS);
    const to = new Date(now + FEED_AHEAD_DAYS * DAY_MS);
    const range = sql`tstzrange(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz, '[)')`;
    const today = zonedParts(new Date(now), found.timeZone).date;
    const [stays, blocks, closures] = await Promise.all([
      // Through the exclusion constraint's index (space, range, these statuses), then the ones that stand.
      this.db.execute<{ id: string; starts_at: string; ends_at: string; confirmed_at: string }>(sql`
        select b.id, b.starts_at, b.ends_at, b.confirmed_at from ${schema.bookings} b
        where b.space_id = ${found.spaceId} and b.status in (${sqlList(BLOCKING_STATUSES)})
          and tstzrange(b.starts_at, b.blocked_until, '[)') && ${range}
          and b.status = 'confirmed'
        order by b.starts_at limit ${FEED_EVENTS_MAX}`),
      this.db
        .select({
          id: block.id,
          startsAt: block.startsAt,
          endsAt: block.endsAt,
          createdAt: block.createdAt,
        })
        .from(block)
        .where(
          and(
            eq(block.spaceId, found.spaceId),
            eq(block.source, 'owner'),
            gt(block.endsAt, from),
            sql`${block.startsAt} < ${to.toISOString()}::timestamptz`,
          ),
        )
        .orderBy(asc(block.startsAt))
        .limit(FEED_EVENTS_MAX),
      this.db
        .select({
          id: exception.id,
          startsOn: exception.startsOn,
          endsOn: exception.endsOn,
          createdAt: exception.createdAt,
        })
        .from(exception)
        .where(
          and(
            eq(exception.locationId, found.locationId),
            sql`${exception.opensMinute} is null and ${exception.closedFromMinute} is null`,
            sql`${exception.endsOn} >= ${addDays(today, -FEED_BACK_DAYS)}::date`,
          ),
        )
        .limit(FEED_EVENTS_MAX),
    ]);
    const text = FEED_TEXT[found.locale];
    const events: IcsEvent[] = [
      ...stays.rows.map((stay) => ({
        uid: feedUid('booking', stay.id),
        stamp: new Date(stay.confirmed_at),
        start: new Date(stay.starts_at),
        end: new Date(stay.ends_at),
        summary: text.booked,
      })),
      ...blocks.map((own) => ({
        uid: feedUid('block', own.id),
        stamp: own.createdAt,
        start: own.startsAt,
        end: own.endsAt,
        summary: text.blocked,
      })),
      ...closures.map((closure) => ({
        uid: feedUid('closure', closure.id),
        stamp: closure.createdAt,
        startsOn: closure.startsOn,
        endsOn: closure.endsOn,
        summary: text.closed,
      })),
    ].slice(0, FEED_EVENTS_MAX);
    const ics = writeIcs(
      {
        prodId: '-//Parkfairy//Space calendar//EN',
        name: text.name(found.label, found.listingName),
        events,
      },
      {
        // One bad row leaves its event out, never the calendar (the 5A.0 note).
        onInvalid: (event) => this.logger.warn({ uid: event.uid }, 'Feed event left out'),
      },
    );
    // A calendar app may ask every few minutes: write when it was last read once a minute at most.
    if (!found.lastFetchedAt || now - found.lastFetchedAt.getTime() > 60_000) {
      await this.db
        .update(feed)
        .set({ lastFetchedAt: sql`now()` })
        .where(
          and(
            eq(feed.id, found.id),
            sql`(${feed.lastFetchedAt} is null or ${feed.lastFetchedAt} < now() - interval '1 minute')`,
          ),
        );
    }
    return ics;
  }
}

function blockView(row: typeof block.$inferSelect): SpaceBlock {
  return {
    id: row.id,
    start: row.startsAt.toISOString(),
    end: row.endsAt.toISOString(),
    source: row.source,
    note: row.note,
    importId: row.importId,
  };
}

function importView(row: typeof imported.$inferSelect): CalendarImport {
  return {
    id: row.id,
    host: row.host,
    createdAt: row.createdAt.toISOString(),
    syncedAt: row.syncedAt?.toISOString() ?? null,
    events: row.eventCount,
    truncated: row.truncated,
    problem: row.problem,
    nextSyncAt: row.nextSyncAt.toISOString(),
  };
}
