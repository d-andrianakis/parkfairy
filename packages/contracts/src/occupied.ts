import { z } from 'zod';

import { contractsRegistry } from './registry.js';

/**
 * "Someone is in my space" (5A.4, #88): a driver arrives and a car is in the space they booked. They
 * say so from the booking page and are moved to a free space in the same listing, or, if none is
 * free, refunded in full. The owners are told and can report the earlier driver through the
 * overstay report (5.2c4). The driver keeps the price they paid whichever space they are given.
 */
export const OCCUPIED_OUTCOMES = ['moved', 'refunded'] as const;
export const OccupiedOutcomeSchema = z
  .enum(OCCUPIED_OUTCOMES)
  .register(contractsRegistry, { id: 'OccupiedOutcome' });
export type OccupiedOutcome = z.infer<typeof OccupiedOutcomeSchema>;

/**
 * How long after a stay starts it may be reported: our reading (not asked), long enough to find the
 * car and go round the garage, short enough that "the space was never free" is still believable.
 * Reporting opens when the stay does: before it, nobody is overstaying yet.
 */
export const OCCUPIED_REPORT_MINUTES = 60;

/** A space's label is the owner's own text, so it is bounded like the rest of them. */
export const OccupiedReportSchema = z
  .object({
    reportedAt: z.iso.datetime(),
    outcome: OccupiedOutcomeSchema,
    /** The space that was occupied: the booking's `spaceLabel` is where the driver was put. */
    fromSpaceLabel: z.string(),
  })
  .register(contractsRegistry, { id: 'OccupiedReport' });
export type OccupiedReport = z.infer<typeof OccupiedReportSchema>;

/** The `code`s the driver's report route answers with besides the booking routes' usual ones. */
export const OCCUPIED_ERROR_CODES = [
  /** Before the stay starts, or more than `OCCUPIED_REPORT_MINUTES` after. */
  'OCCUPIED_OUT_OF_WINDOW',
  /** Once to a booking. */
  'OCCUPIED_REPORTED',
  /** The bank is disputing the payment: support settles this one, not a button. */
  'OCCUPIED_NEEDS_SUPPORT',
] as const;
export type OccupiedErrorCode = (typeof OCCUPIED_ERROR_CODES)[number];

/**
 * How many times in `OCCUPIED_CLAIMS_DAYS` a driver may be refunded for a space they found occupied
 * before the next is support's to look at (`OCCUPIED_NEEDS_SUPPORT`). Our reading (not asked): the claim
 * can't be checked, so a driver who keeps making it with no space free is looked at by a person.
 */
export const OCCUPIED_REFUNDS_PER_DRIVER = 2;
export const OCCUPIED_CLAIMS_DAYS = 90;

/**
 * Whether a booking may be reported now: confirmed, begun, within the window and before the stay is
 * over (a stay already used is not "occupied"), not reported before, and no extension of another
 * stay (5A.5), whose space is the parent's and whose start finds the driver already parked.
 */
export function canReportOccupied(
  booking: {
    status: string;
    startsAt: Date;
    endsAt: Date;
    occupiedReportedAt: Date | null;
    continuesBookingId: string | null;
  },
  now: Date,
): boolean {
  if (booking.status !== 'confirmed' || booking.occupiedReportedAt) return false;
  if (booking.continuesBookingId !== null) return false;
  if (now >= booking.endsAt) return false;
  const since = now.getTime() - booking.startsAt.getTime();
  return since >= 0 && since <= OCCUPIED_REPORT_MINUTES * 60_000;
}
