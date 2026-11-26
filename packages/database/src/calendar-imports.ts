/**
 * The worker's side of imported calendars (5A.7): claim the ones due, put what a fetch found in as
 * the space's blocks, or say why it failed. Fetching and parsing are the worker's own; nothing here
 * touches the network.
 */
import {
  CALENDAR_IMPORT_EVERY_MINUTES,
  CALENDAR_SYNC_LIMITS,
  type CalendarImportProblem,
} from '@parkfairy/contracts';
import { type SQL, sql } from 'drizzle-orm';

import type { Database } from './client.js';
import {
  emailOutbox,
  listingOwners,
  type OutboxBooking,
  ownerProfiles,
  parkingLocations,
  parkingSpaceBlocks,
  spaceCalendarFeeds,
  spaceCalendarImports,
} from './schema/index.js';

/** How long a claimed fetch is the claimer's: past it, a run that died gives the import back. */
export const IMPORT_CLAIM_MINUTES = 10;
/** The longest wait after fetches that keep failing; each failure doubles the last, from 30 minutes. */
export const IMPORT_BACKOFF_MAX_MINUTES = 6 * 60;
/** Bookings one fetch tells the owners about, at most: past it, the page shows the clash anyway. */
export const IMPORT_CONFLICTS_MAX = 20;

export interface DueImport {
  id: string;
  /** Encrypted: the worker reads it with `calendarUrlContext(id)`. */
  urlEncrypted: string;
  /** The listing's zone: an all-day or floating event is read on its clock. */
  timeZone: string;
}

/**
 * Up to `limit` imports due, oldest first, each claimed for IMPORT_CLAIM_MINUTES (two workers never
 * fetch the same one: `skip locked`, then the claim moves it out of the due set).
 */
export async function claimDueImports(db: Database, limit: number): Promise<DueImport[]> {
  const { rows } = await db.execute<{ id: string; url_encrypted: string; time_zone: string }>(sql`
    update ${spaceCalendarImports} i
    set next_sync_at = now() + make_interval(mins => ${IMPORT_CLAIM_MINUTES}), attempted_at = now()
    from ${parkingLocations} l
    where l.id = i.location_id and i.id in (
      select di.id from ${spaceCalendarImports} di
      join ${parkingLocations} dl on dl.id = di.location_id
      join parking_spaces ds on ds.id = di.space_id
      left join owner_profiles dp on dp.id = dl.owner_id
      left join users du on du.id = dp.user_id
      -- Only what can be booked or soon will be: a draft's, a suspended listing's, a space out of use
      -- or a suspended owner's imports wait, so made-up listings can't fill the queue (security review).
      where di.next_sync_at <= now() and dl.status in ('in_review', 'changes_requested', 'published')
        and ds.is_active and du.suspended_at is null
      order by di.next_sync_at limit ${limit} for update of di skip locked)
    returning i.id, i.url_encrypted, l.time_zone`);
  return rows.map((row) => ({
    id: row.id,
    urlEncrypted: row.url_encrypted,
    timeZone: row.time_zone,
  }));
}

export interface ImportedEvent {
  start: Date;
  end: Date;
}

/**
 * What a fetch found becomes the space's blocks from that calendar, all at once: the old ones go,
 * the new ones come in, under the listing's lock (the one holds and owners' blocks are written
 * under). Nothing is cancelled: a confirmed stay a new block meets stays booked, and each owner of
 * the listing is told of it, once per stay and calendar. Returns the stays told about, or null if
 * the import was removed meanwhile.
 */
export async function saveImportedEvents(
  db: Database,
  importId: string,
  events: readonly ImportedEvent[],
  truncated: boolean,
): Promise<{ conflicts: number; changed: boolean } | null> {
  // Earliest first, as stored and compared, whatever order the calendar listed them in.
  const kept = [...events]
    .sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime())
    .slice(0, CALENDAR_SYNC_LIMITS.eventsPerImport);
  const capped = truncated || events.length > kept.length;
  // The usual fetch finds what the last one did: then only the import's times move, with no lock
  // on the listing and no blocks rewritten (performance review). Only the worker holding the claim
  // writes this import's blocks, so what is read here stays true until the update.
  const { rows: stored } = await db.execute<{ starts_at: string; ends_at: string }>(sql`
    select starts_at, ends_at from ${parkingSpaceBlocks} where import_id = ${importId}
    order by starts_at, ends_at`);
  const same =
    stored.length === kept.length &&
    stored.every(
      (row, i) =>
        new Date(row.starts_at).getTime() === kept[i]?.start.getTime() &&
        new Date(row.ends_at).getTime() === kept[i]?.end.getTime(),
    );
  if (same) {
    const { rows: touched } = await db.execute<{ id: string }>(sql`
      update ${spaceCalendarImports}
      set synced_at = now(), event_count = ${kept.length}, truncated = ${capped}, problem = null,
        failures = 0, next_sync_at = now() + make_interval(mins => ${CALENDAR_IMPORT_EVERY_MINUTES})
      where id = ${importId} returning id`);
    return touched.length > 0 ? { conflicts: 0, changed: false } : null;
  }
  return db.transaction(async (tx) => {
    const { rows: locked } = await tx.execute<{ id: string }>(sql`
      select l.id from ${parkingLocations} l
      where l.id = (select location_id from ${spaceCalendarImports} where id = ${importId})
      for no key update`);
    if (locked.length === 0) return null;
    const { rows: found } = await tx.execute<{
      location_id: string;
      space_id: string;
      time_zone: string;
    }>(sql`
      select i.location_id, i.space_id, l.time_zone from ${spaceCalendarImports} i
      join ${parkingLocations} l on l.id = i.location_id
      where i.id = ${importId} for update of i`);
    const row = found[0];
    if (!row) return null;
    await tx.delete(parkingSpaceBlocks).where(sql`${parkingSpaceBlocks.importId} = ${importId}`);
    if (kept.length > 0) {
      await tx.insert(parkingSpaceBlocks).values(
        kept.map((event) => ({
          locationId: row.location_id,
          spaceId: row.space_id,
          source: 'import' as const,
          importId,
          startsAt: event.start,
          endsAt: event.end,
        })),
      );
    }
    await tx.execute(sql`
      update ${spaceCalendarImports}
      set synced_at = now(), event_count = ${kept.length}, truncated = ${capped},
        problem = null, failures = 0,
        next_sync_at = now() + make_interval(mins => ${CALENDAR_IMPORT_EVERY_MINUTES})
      where id = ${importId}`);
    // Stays that stand and aren't over, which a block of this calendar now meets.
    const { rows: clashes } = await tx.execute<{
      id: string;
      reference: string;
      listing_name: string | null;
      listing_address: string | null;
      listing_locale: string;
      space_label: string;
      starts_at: string;
      ends_at: string;
      total_minor: number;
      currency: string;
    }>(sql`
      select b.id, b.reference, b.listing_name, b.listing_address, b.listing_locale, b.space_label,
        b.starts_at, b.ends_at, b.total_minor, b.currency
      from bookings b
      where b.space_id = ${row.space_id} and b.status = 'confirmed' and b.ends_at > now()
        and exists (select 1 from ${parkingSpaceBlocks} k where k.import_id = ${importId}
          and k.location_id = ${row.location_id}
          and tstzrange(k.starts_at, k.ends_at, '[)') && tstzrange(b.starts_at, b.ends_at, '[)'))
      order by b.starts_at limit ${IMPORT_CONFLICTS_MAX}`);
    if (clashes.length > 0) {
      const { rows: owners } = await tx.execute<{ user_id: string }>(sql`
        select p.user_id from ${listingOwners} o join ${ownerProfiles} p on p.id = o.owner_id
        where o.location_id = ${row.location_id}`);
      const values = clashes.flatMap((clash) => {
        const booking: OutboxBooking = {
          id: clash.id,
          listingId: row.location_id,
          reference: clash.reference,
          address: clash.listing_address,
          contentLocale: clash.listing_locale,
          spaceLabel: clash.space_label,
          start: new Date(clash.starts_at).toISOString(),
          end: new Date(clash.ends_at).toISOString(),
          timeZone: row.time_zone,
          totalMinor: clash.total_minor,
          currency: clash.currency,
        };
        return owners.map(({ user_id: userId }) => ({
          kind: 'calendar-import-conflict' as const,
          userId,
          payload: { listingName: clash.listing_name ?? undefined, booking },
          // Once per stay, space and owner, however many fetches see it, and however often the same
          // calendar is removed and brought in again (security review).
          dedupeKey: `calendar-import:${row.space_id}:${clash.id}:owner:${userId}`,
        }));
      });
      if (values.length > 0) {
        await tx
          .insert(emailOutbox)
          .values(values)
          .onConflictDoNothing({ target: emailOutbox.dedupeKey });
      }
    }
    return { conflicts: clashes.length, changed: true };
  });
}

/**
 * A fetch that failed: why, and when to try again, each failure waiting twice the last (30 minutes,
 * an hour, … six hours at most). The blocks it brought in last time stay: a site down for an hour
 * shouldn't free a space it has booked.
 */
export async function markImportFailed(
  db: Database,
  importId: string,
  problem: CalendarImportProblem,
): Promise<void> {
  await db.execute(sql`
    update ${spaceCalendarImports}
    set problem = ${problem}, failures = least(failures + 1, 32),
      next_sync_at = now() + make_interval(mins => least(
        ${CALENDAR_IMPORT_EVERY_MINUTES} * power(2, least(failures, 10))::int,
        ${IMPORT_BACKOFF_MAX_MINUTES}))
    where id = ${importId}`);
}

/**
 * Blocks that ended before `before`: never shown or read again, and an owner's count against the
 * space's limit only while ahead. Imported ones are replaced by each fetch anyway; this catches a
 * calendar that stopped answering.
 */
export async function deleteEndedSpaceBlocks(db: Database, before: Date): Promise<number> {
  // Counted, not returned: a backlog of ids has no business crossing to Node (performance review).
  const { rowCount } = await db.execute(
    sql`delete from ${parkingSpaceBlocks} where ends_at < ${before.toISOString()}::timestamptz`,
  );
  return rowCount ?? 0;
}

/**
 * Someone's feeds of one listing's spaces (5A.7), as they stop running it: removed, or leaving. A
 * fetch checks the role anyway; this stops an old address waking up if they are invited back
 * (security review). `userOf` is the person's account id, or SQL that finds it.
 */
export async function dropCalendarFeeds(
  tx: Pick<Database, 'execute'>,
  locationId: string,
  userOf: string | SQL,
): Promise<void> {
  await tx.execute(sql`
    delete from ${spaceCalendarFeeds} f using parking_spaces s
    where s.id = f.space_id and s.location_id = ${locationId} and f.user_id = (${userOf})`);
}

/** What an imported calendar's address is encrypted bound to: its own row (`FieldCrypto`). */
export const calendarUrlContext = (importId: string) => `calendar-import:${importId}`;
/**
 * What the address's keyed hash is taken under, for the one-per-space index: versioned, so a new
 * key can sit beside the old while rows are hashed again, and per space, so a dump doesn't show
 * two spaces bringing in the same calendar (security review).
 */
export const calendarUrlHashContext = (spaceId: string) => `calendar-import-url:v1:${spaceId}`;

/**
 * A claimed import whose address won't decrypt (a key changed, a database restored from elsewhere):
 * ours to fix, not the calendar's, so the owner's page says nothing; it waits six hours rather than
 * being claimed again every ten minutes (security review).
 */
export async function deferImport(db: Database, importId: string): Promise<void> {
  await db.execute(sql`
    update ${spaceCalendarImports}
    set next_sync_at = now() + make_interval(mins => ${IMPORT_BACKOFF_MAX_MINUTES})
    where id = ${importId}`);
}
