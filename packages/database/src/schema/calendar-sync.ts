/**
 * Calendar sync (5A.7): a space kept from bookings for a while, by its owner or by another
 * platform's calendar; each space's private feed; and the calendars brought in for a space.
 *
 * A block is not a booking: it moves no money and has no driver, so it lives apart from `bookings`
 * and its exclusion constraint. Availability (`apps/api/src/parking/availability.ts`) reads both.
 * A block and a booking can't both be written over one another, because each is written under the
 * listing's row lock (a hold takes it `FOR SHARE`, a block `FOR NO KEY UPDATE`).
 */
import {
  CALENDAR_IMPORT_PROBLEMS,
  CALENDAR_SYNC_LIMITS,
  type CalendarImportProblem,
  type Locale,
  SPACE_BLOCK_SOURCES,
  type SpaceBlockSource,
  SUPPORTED_LOCALES,
} from '@parkfairy/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from './auth.js';
import { parkingLocations, parkingSpaces } from './parking.js';

/** `'a', 'b'` list for CHECK constraints built from trusted constants (never user input). */
const sqlList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
const limit = (value: number) => sql.raw(String(value));
const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Another platform's calendar for one space (5A.7), fetched by the worker every 30 minutes. The
 * address is a secret of that platform's (whoever has it reads the calendar), so it is stored
 * encrypted (decided 2026-11-22), bound to its row, never sent back to a browser or written to a
 * log: the owner sees its host. Phase 6's retention list has it.
 */
export const spaceCalendarImports = pgTable(
  'space_calendar_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => parkingLocations.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => parkingSpaces.id, { onDelete: 'cascade' }),
    /** `FieldCrypto.encrypt(url, 'calendar-import:<id>')`: only the API and the worker read it. */
    urlEncrypted: text('url_encrypted').notNull(),
    /** `FieldCrypto.hash(url, 'calendar-import-url')`: what keeps one address once on a space. */
    urlHash: text('url_hash').notNull(),
    /** What the owner sees of the address. */
    host: text('host').notNull(),
    /** Who brought it in; it stays when they leave the listing, as the listing's own setting. */
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: instant('created_at').defaultNow().notNull(),
    /** The worker's claim on it: a fetch due now, or held by a run until this passes. */
    nextSyncAt: instant('next_sync_at').defaultNow().notNull(),
    /** When a fetch last began, worked or not: what "fetch now" waits on. */
    attemptedAt: instant('attempted_at'),
    syncedAt: instant('synced_at'),
    eventCount: integer('event_count'),
    truncated: boolean('truncated').notNull().default(false),
    /** Why the last fetch failed; null after one that worked. */
    problem: text('problem').$type<CalendarImportProblem>(),
    /** Fetches failed in a row, which lengthen the wait to the next (six hours at most). */
    failures: smallint('failures').notNull().default(0),
  },
  (t) => [
    // The same address twice on a space would only double its blocks.
    uniqueIndex('space_calendar_imports_space_url_idx').on(t.spaceId, t.urlHash),
    // The worker's sweep: what is due.
    index('space_calendar_imports_due_idx').on(t.nextSyncAt),
    // The listing's cascade, and deleting an account that brought one in.
    index('space_calendar_imports_location_idx').on(t.locationId),
    index('space_calendar_imports_created_by_idx')
      .on(t.createdBy)
      .where(sql`${t.createdBy} is not null`),
    check('space_calendar_imports_url_check', sql`${t.urlHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'space_calendar_imports_problem_check',
      sql`${t.problem} is null or ${t.problem} in (${sqlList(CALENDAR_IMPORT_PROBLEMS)})`,
    ),
    check(
      'space_calendar_imports_events_check',
      sql`${t.eventCount} is null or ${t.eventCount} between 0 and ${limit(CALENDAR_SYNC_LIMITS.eventsPerImport)}`,
    ),
  ],
);

/**
 * A space kept from bookings for `[starts_at, ends_at)`: by the owner (on the half hour, with their
 * own note), or by an event of an imported calendar (any time, no note: other platforms put guests'
 * names in the summary, and we keep none of it). An owner's blocks on a space never overlap each
 * other (migration 0055's exclusion constraint); imported ones may, as the other calendar has them.
 */
export const parkingSpaceBlocks = pgTable(
  'parking_space_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** The space's listing, kept here so availability reads a listing's blocks in one probe. */
    locationId: uuid('location_id')
      .notNull()
      .references(() => parkingLocations.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => parkingSpaces.id, { onDelete: 'cascade' }),
    source: text('source').$type<SpaceBlockSource>().notNull(),
    /** The imported calendar it came from; its blocks go with it. */
    importId: uuid('import_id').references(() => spaceCalendarImports.id, { onDelete: 'cascade' }),
    startsAt: instant('starts_at').notNull(),
    endsAt: instant('ends_at').notNull(),
    note: text('note'),
    /** Who set an owner's block: a co-owner or a manager may have. */
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: instant('created_at').defaultNow().notNull(),
  },
  (t) => [
    // Availability (search, holds, moves, extensions): a listing's blocks meeting a stay. GiST on the
    // range, as the bookings' own (`bookings_taken_by_listing_idx`); written in migration 0055.
    // A space's upcoming blocks, for its page and feed, and the space's cascade.
    index('parking_space_blocks_space_ends_idx').on(t.spaceId, t.endsAt),
    index('parking_space_blocks_import_idx')
      .on(t.importId)
      .where(sql`${t.importId} is not null`),
    index('parking_space_blocks_created_by_idx')
      .on(t.createdBy)
      .where(sql`${t.createdBy} is not null`),
    check('parking_space_blocks_range_check', sql`${t.startsAt} < ${t.endsAt}`),
    check(
      'parking_space_blocks_source_check',
      sql`${t.source} in (${sqlList(SPACE_BLOCK_SOURCES)})`,
    ),
    // An owner's block is theirs, on the half hour, with an optional note; an imported one is the
    // calendar's, with no note.
    check(
      'parking_space_blocks_kind_check',
      sql`case when ${t.source} = 'import' then ${t.importId} is not null and ${t.note} is null else ${t.importId} is null and extract(epoch from ${t.startsAt})::bigint % 1800 = 0 and extract(epoch from ${t.endsAt})::bigint % 1800 = 0 and (${t.note} is null or char_length(${t.note}) between 1 and ${limit(CALENDAR_SYNC_LIMITS.noteLength)}) end`,
    ),
  ],
);

/**
 * A space's private calendar feed, one per person: the address carries a secret, kept here only as
 * its SHA-256, so a leaked table opens no calendar. Making another replaces the row (and so the
 * secret). Every fetch checks the person still runs the listing.
 */
export const spaceCalendarFeeds = pgTable(
  'space_calendar_feeds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => parkingSpaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Hex SHA-256 of the secret in the address. */
    tokenHash: text('token_hash').notNull().unique(),
    /** The language its event titles are written in. */
    locale: text('locale').$type<Locale>().notNull(),
    createdAt: instant('created_at').defaultNow().notNull(),
    /** To the minute at most: a calendar app may ask every few minutes, and this is a write. */
    lastFetchedAt: instant('last_fetched_at'),
  },
  (t) => [
    uniqueIndex('space_calendar_feeds_space_user_idx').on(t.spaceId, t.userId),
    index('space_calendar_feeds_user_idx').on(t.userId),
    check('space_calendar_feeds_token_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check('space_calendar_feeds_locale_check', sql`${t.locale} in (${sqlList(SUPPORTED_LOCALES)})`),
  ],
);
