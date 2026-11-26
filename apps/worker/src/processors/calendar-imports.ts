import { CALENDAR_SYNC_LIMITS, HOURS_EXCEPTION_AHEAD_DAYS } from '@parkfairy/contracts';
import {
  calendarUrlContext,
  claimDueImports,
  deferImport,
  type DueImport,
  markImportFailed,
  saveImportedEvents,
} from '@parkfairy/database';

import { NotACalendar, readCalendar } from '../calendar/ics-read.js';
import { fetchCalendar, FetchRefused } from '../calendar/safe-fetch.js';
import { type ProcessorContext, type QueueProcessor, QUEUES } from '../queues.js';

const DAY_MS = 24 * 60 * 60_000;
/** Imports one claim takes: four at a time, 15 s each at worst, a claim is done within 45 s. */
export const IMPORTS_PER_RUN = 12;
/**
 * A run claims again while claims come back full and time is left, so a backlog drains at the
 * pace fetching allows rather than 12 a minute (security review): under the minute between runs.
 */
export const RUN_MS = 40_000;
export const FETCHES_AT_ONCE = 4;

type Fetch = typeof fetchCalendar;

/**
 * One run: claims what is due, fetches and reads each, and saves what it found or why it failed.
 * The address is never logged (it is the other platform's secret), only the import's id.
 */
export async function syncCalendarImports(
  {
    db,
    logger,
    signal,
    calendarCrypto,
  }: Pick<ProcessorContext, 'db' | 'logger' | 'signal' | 'calendarCrypto'>,
  fetch: Fetch = fetchCalendar,
  now: () => Date = () => new Date(),
  clock: () => number = Date.now,
): Promise<{ synced: number; failed: number }> {
  const totals = { synced: 0, failed: 0 };
  const until = clock() + RUN_MS;
  for (;;) {
    const due = await claimDueImports(db, IMPORTS_PER_RUN);
    await syncClaimed(due, { db, logger, signal, calendarCrypto }, fetch, now, totals);
    // A claim that wasn't full emptied the queue; past the run's time the next run carries on.
    if (due.length < IMPORTS_PER_RUN || signal?.aborted || clock() >= until) return totals;
  }
}

/** Fetches and saves one claim's imports, FETCHES_AT_ONCE at a time. */
async function syncClaimed(
  due: DueImport[],
  {
    db,
    logger,
    signal,
    calendarCrypto,
  }: Pick<ProcessorContext, 'db' | 'logger' | 'signal' | 'calendarCrypto'>,
  fetch: Fetch,
  now: () => Date,
  totals: { synced: number; failed: number },
): Promise<void> {
  const queue = [...due];
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      // A shutdown leaves the rest claimed; the claim lapses and the next worker takes them.
      if (signal?.aborted) return;
      try {
        if (!calendarCrypto) throw new Error('The calendar queue needs CALENDAR_URL_KEY');
        let url: string;
        try {
          url = calendarCrypto.decrypt(next.urlEncrypted, calendarUrlContext(next.id));
        } catch {
          // Ours to fix (a key changed, a database restored from elsewhere), not the calendar's: said
          // loudly here, nothing on the owner's page, and the row waits rather than coming back in
          // ten minutes (security review).
          logger.error({ importId: next.id }, 'imported calendar address does not decrypt');
          await deferImport(db, next.id);
          continue;
        }
        const text = await fetch(url, { signal });
        const at = now();
        const { events, truncated } = readCalendar(text, {
          zone: next.timeZone,
          now: at,
          until: new Date(at.getTime() + HOURS_EXCEPTION_AHEAD_DAYS * DAY_MS),
          max: CALENDAR_SYNC_LIMITS.eventsPerImport,
        });
        const saved = await saveImportedEvents(db, next.id, events, truncated);
        totals.synced++;
        if (saved?.conflicts) {
          logger.info(
            { importId: next.id, conflicts: saved.conflicts },
            'imported calendar clashes',
          );
        }
      } catch (error) {
        if (signal?.aborted) return;
        const problem =
          error instanceof FetchRefused
            ? error.problem
            : error instanceof NotACalendar
              ? 'notCalendar'
              : null;
        // Anything else is ours (the database), not the calendar's: thrown, and the claim lapses.
        if (!problem) throw error;
        totals.failed++;
        await markImportFailed(db, next.id, problem);
        logger.info({ importId: next.id, problem }, 'imported calendar not fetched');
      }
    }
  };
  // Every fetcher finishes before the claim's outcome is known: one failing must not end the job
  // while the others still fetch and save behind it (performance review).
  const outcomes = await Promise.allSettled(Array.from({ length: FETCHES_AT_ONCE }, work));
  const failure = outcomes.find((one) => one.status === 'rejected');
  if (failure) throw failure.reason;
}

export const calendarImportsProcessor: QueueProcessor = {
  queue: QUEUES.calendar,
  concurrency: 1,
  // One run at a time over every worker process: the claims would keep two apart, but the pace is
  // per platform (Airbnb's servers), and one run's four at a time is enough.
  globalConcurrency: 1,
  schedules: [{ id: 'sync-calendar-imports', everyMs: 60_000 }],
  async process(job, context) {
    switch (job.name) {
      case 'sync-calendar-imports':
        return syncCalendarImports(context);
      default:
        throw new Error(`Unknown calendar job: ${job.name}`);
    }
  },
};
