import {
  deleteEndedHoursExceptions,
  deleteEndedSpaceBlocks,
  deleteStaleHolds,
  deleteUnconfirmedAccounts,
  expireLapsedHolds,
  lapseUnansweredRequests,
  purgeListingHandovers,
  purgeListingInvites,
  purgeStripeEvents,
} from '@parkfairy/database';
import { sql } from 'drizzle-orm';

import { type QueueProcessor, QUEUES } from '../queues.js';

/**
 * How long an address may stay unconfirmed. Anyone can sign up with a stranger's address, so
 * these rows must not stay (GDPR). A week outlives the emailed link because signing in sends a
 * new one, so someone back after a few days still gets in.
 */
export const UNCONFIRMED_ACCOUNT_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Long enough to look into a complaint about a hold; it says who looked at which space when. */
export const STALE_HOLD_DAYS = 7;
/** Stripe retries an event for three days; past a week its record spares nothing. */
export const STRIPE_EVENT_DAYS = 7;
/**
 * Invites settled or lapsed this long ago go (#56): they hold an address that may be no account's
 * (GDPR); a month is enough to answer "who invited me, and when".
 */
export const LISTING_INVITE_DAYS_KEPT = 30;

export const maintenanceProcessor: QueueProcessor = {
  queue: QUEUES.maintenance,
  concurrency: 1,
  schedules: [
    { id: 'heartbeat', everyMs: 60_000 },
    { id: 'delete-unconfirmed-accounts', everyMs: DAY_MS / 4 },
    // Often enough that an entry goes within hours of its last day.
    { id: 'delete-ended-hours-exceptions', everyMs: DAY_MS / 4 },
    // Blocks of spaces (5A.7) that ended a day ago or more.
    { id: 'delete-ended-space-blocks', everyMs: DAY_MS / 4 },
    // Availability already reads a lapsed hold as free; this lets the exclusion constraint too,
    // so a confirmation after the hold (decision #3) sees the space as it is.
    { id: 'expire-lapsed-holds', everyMs: 60_000 },
    // Requests nobody answered in time (5A.8): declined, and the driver told within a minute.
    { id: 'lapse-unanswered-requests', everyMs: 60_000 },
    { id: 'delete-stale-holds', everyMs: DAY_MS / 24 },
    { id: 'purge-stripe-events', everyMs: DAY_MS },
    { id: 'purge-listing-invites', everyMs: DAY_MS },
    { id: 'purge-listing-handovers', everyMs: DAY_MS },
  ],
  async process(job, { db, logger }) {
    switch (job.name) {
      case 'heartbeat': {
        // Proves the scheduler → worker → database path end to end.
        await db.execute(sql`select 1`);
        logger.debug({ jobId: job.id }, 'maintenance heartbeat');
        return { ok: true };
      }
      case 'delete-unconfirmed-accounts': {
        const before = new Date(Date.now() - UNCONFIRMED_ACCOUNT_DAYS * DAY_MS);
        const deleted = await deleteUnconfirmedAccounts(db, before);
        logger.info({ deleted }, 'unconfirmed accounts deleted');
        return { deleted };
      }
      case 'delete-ended-hours-exceptions': {
        const deleted = await deleteEndedHoursExceptions(db, new Date());
        logger.info({ deleted }, 'ended closures and special hours deleted');
        return { deleted };
      }
      case 'delete-ended-space-blocks': {
        const deleted = await deleteEndedSpaceBlocks(db, new Date(Date.now() - DAY_MS));
        logger.info({ deleted }, 'ended space blocks deleted');
        return { deleted };
      }
      case 'expire-lapsed-holds': {
        const expired = await expireLapsedHolds(db, new Date());
        if (expired > 0) logger.info({ expired }, 'lapsed holds expired');
        return { expired };
      }
      case 'lapse-unanswered-requests': {
        const lapsed = await lapseUnansweredRequests(db, new Date());
        if (lapsed > 0) logger.info({ lapsed }, 'unanswered requests declined');
        return { lapsed };
      }
      case 'delete-stale-holds': {
        const deleted = await deleteStaleHolds(db, new Date(Date.now() - STALE_HOLD_DAYS * DAY_MS));
        logger.info({ deleted }, 'stale holds deleted');
        return { deleted };
      }
      case 'purge-stripe-events': {
        const purged = await purgeStripeEvents(
          db,
          new Date(Date.now() - STRIPE_EVENT_DAYS * DAY_MS),
        );
        if (purged > 0) logger.info({ purged }, 'old Stripe events purged');
        return { purged };
      }
      case 'purge-listing-handovers': {
        const purged = await purgeListingHandovers(
          db,
          new Date(Date.now() - LISTING_INVITE_DAYS_KEPT * DAY_MS),
        );
        if (purged > 0) logger.info({ purged }, 'old handover offers purged');
        return { purged };
      }
      case 'purge-listing-invites': {
        const purged = await purgeListingInvites(
          db,
          new Date(Date.now() - LISTING_INVITE_DAYS_KEPT * DAY_MS),
        );
        if (purged > 0) logger.info({ purged }, 'old listing invites purged');
        return { purged };
      }
      default:
        throw new Error(`Unknown maintenance job "${job.name}"`);
    }
  },
};
