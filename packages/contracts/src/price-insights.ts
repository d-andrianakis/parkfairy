import { z } from 'zod';

import { AreaIdSchema } from './areas.js';
import { MoneySchema } from './parking.js';
import { contractsRegistry } from './registry.js';

/**
 * Pricing help (5A.6): a price suggested to an owner on the prices step, and the earnings estimator
 * on the landing pages. Both are advice from what live listings and their bookings show, never a
 * promise, and nothing is ever applied to a listing without the owner pressing for it.
 */

/** How far the suggestion looks around the listing's pin before falling back to its area. */
export const PRICE_SUGGESTION_RADIUS_METERS = 1000;

/**
 * Fewer live listings than this, or fewer owners behind them, and nothing is said: one or two
 * listings' figures would be their owners' business, not a market (and an estimate from them would
 * tell a competitor how one garage is doing).
 */
export const PRICE_INSIGHT_MIN_LISTINGS = 3;

/** The estimator reads the whole days before today, this many. */
export const ESTIMATE_WINDOW_DAYS = 90;
/** Fewer confirmed stays than this in the window and the occupancy says nothing yet. */
export const ESTIMATE_MIN_BOOKINGS = 10;
/**
 * No owner's listings may hold more than this share of the area's booked time, or the figure is
 * that owner's occupancy with other people's empty listings around it.
 */
export const ESTIMATE_MAX_OWNER_SHARE = 0.5;
/** The booked time a day is said to the half hour: an illustration, not a reading of one garage. */
export const ESTIMATE_MINUTES_STEP = 30;
/** The spaces a visitor can ask about. */
export const ESTIMATE_SPACES_MAX = 20;
/** A month, for the estimate: the same 30 days a monthly booking uses (#87). */
export const ESTIMATE_DAYS_PER_MONTH = 30;

export const PRICE_SUGGESTION_BASES = ['nearby', 'area'] as const;
export const PriceSuggestionBasisSchema = z
  .enum(PRICE_SUGGESTION_BASES)
  .register(contractsRegistry, { id: 'PriceSuggestionBasis' });
export type PriceSuggestionBasis = z.infer<typeof PriceSuggestionBasisSchema>;

export const PriceSuggestionSchema = z
  .object({
    /** Within PRICE_SUGGESTION_RADIUS_METERS of the pin, or else the listing's area. */
    basis: PriceSuggestionBasisSchema,
    /** The live listings it comes from, the owner's own one left out. */
    listings: z.int().min(PRICE_INSIGHT_MIN_LISTINGS),
    /** Their middle hourly rate, rounded to 10 cents. */
    hourlyRate: MoneySchema,
    /** Their middle daily cap, to the euro: null unless enough of them have one. */
    dailyMax: MoneySchema.nullable(),
  })
  .register(contractsRegistry, { id: 'PriceSuggestion' });
export type PriceSuggestion = z.infer<typeof PriceSuggestionSchema>;

export const OwnerPriceSuggestionSchema = z
  .object({ suggestion: PriceSuggestionSchema.nullable() })
  .register(contractsRegistry, { id: 'OwnerPriceSuggestion' });
export type OwnerPriceSuggestion = z.infer<typeof OwnerPriceSuggestionSchema>;

export const EarningsEstimateQuerySchema = z
  .object({ area: AreaIdSchema })
  .register(contractsRegistry, { id: 'EarningsEstimateQuery' });
export type EarningsEstimateQuery = z.infer<typeof EarningsEstimateQuerySchema>;

/**
 * What one space earned the area's live listings, on average: the parts the estimate multiplies.
 * Deliberately coarse, and never the number of listings: with exact figures, the difference
 * between two answers (another area's, or the day before a listing went) would be one listing's
 * bookings (security review 5A.6). There is no fallback to the city for the same reason.
 */
export const EarningsEstimateSchema = z
  .object({
    windowDays: z.int().positive(),
    /** Minutes a day an active space was booked, on average over the window, to ESTIMATE_MINUTES_STEP. */
    bookedMinutesPerDay: z
      .int()
      .min(0)
      .max(1440)
      .refine((minutes) => minutes % ESTIMATE_MINUTES_STEP === 0),
    /** The listings' middle hourly rate, rounded to 10 cents. */
    hourlyRate: MoneySchema,
    /** Parkfairy's commission now, in basis points (#15). */
    commissionBps: z.int().min(0).max(10_000),
  })
  .register(contractsRegistry, { id: 'EarningsEstimate' });
export type EarningsEstimate = z.infer<typeof EarningsEstimateSchema>;

export const EarningsEstimateResponseSchema = z
  .object({ estimate: EarningsEstimateSchema.nullable() })
  .register(contractsRegistry, { id: 'EarningsEstimateResponse' });
export type EarningsEstimateResponse = z.infer<typeof EarningsEstimateResponseSchema>;

/** Rounds a middle price (Postgres gives a fraction) to `step` minor units, never to nothing. */
export function roundPriceMinor(value: number, step: number): number {
  return Math.max(step, Math.round(value / step) * step);
}

/**
 * A month's earnings for `spaces` spaces booked as the area's are, at its middle rate, after the
 * commission, in minor units rounded down to the euro: an illustration, so it errs low. Hourly
 * pricing only, so daily caps and long-stay discounts (which only lower it) are left out, and the
 * page says so.
 */
export function estimateMonthlyMinor(estimate: EarningsEstimate, spaces: number): number {
  const perSpace =
    (estimate.bookedMinutesPerDay * ESTIMATE_DAYS_PER_MONTH * estimate.hourlyRate.amountMinor) / 60;
  const kept = (perSpace * (10_000 - estimate.commissionBps)) / 10_000;
  return Math.floor((kept * spaces) / 100) * 100;
}

/** The visitor's number of spaces from a query string: 1 when missing or not a whole number in range. */
export function parseEstimateSpaces(raw: string | undefined): number {
  if (raw === undefined || !/^\d{1,2}$/.test(raw)) return 1;
  const spaces = Number(raw);
  return spaces >= 1 && spaces <= ESTIMATE_SPACES_MAX ? spaces : 1;
}
