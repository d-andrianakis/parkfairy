import { describe, expect, it } from 'vitest';

import {
  type EarningsEstimate,
  EarningsEstimateQuerySchema,
  EarningsEstimateSchema,
  ESTIMATE_SPACES_MAX,
  estimateMonthlyMinor,
  OwnerPriceSuggestionSchema,
  parseEstimateSpaces,
  PRICE_INSIGHT_MIN_LISTINGS,
  roundPriceMinor,
} from './price-insights.js';

const eur = (amountMinor: number) => ({ amountMinor, currency: 'EUR' as const });
const estimate: EarningsEstimate = {
  windowDays: 90,
  bookedMinutesPerDay: 240,
  hourlyRate: eur(250),
  commissionBps: 1000,
};

describe('estimateMonthlyMinor', () => {
  it('multiplies hours a day, 30 days and the rate, less the commission, per space', () => {
    // 4 h × 30 × €2.50 = €300, less 10% = €270 a space.
    expect(estimateMonthlyMinor(estimate, 1)).toBe(27_000);
    expect(estimateMonthlyMinor(estimate, 3)).toBe(81_000);
  });

  it('rounds down to the euro, so the illustration errs low', () => {
    // 30 min × 30 × €2.55 / 60 = €38.25, less 10% = €34.425.
    const odd = { ...estimate, bookedMinutesPerDay: 30, hourlyRate: eur(255) };
    expect(estimateMonthlyMinor(odd, 1)).toBe(3_400);
  });

  it('is nothing when nothing was booked, and everything when nothing is kept', () => {
    expect(estimateMonthlyMinor({ ...estimate, bookedMinutesPerDay: 0 }, 5)).toBe(0);
    expect(estimateMonthlyMinor({ ...estimate, commissionBps: 0 }, 1)).toBe(30_000);
    expect(estimateMonthlyMinor({ ...estimate, commissionBps: 10_000 }, 1)).toBe(0);
  });

  it('stays an exact integer at the largest inputs', () => {
    const full = { ...estimate, bookedMinutesPerDay: 1440, hourlyRate: eur(100_000) };
    const value = estimateMonthlyMinor(full, ESTIMATE_SPACES_MAX);
    expect(Number.isSafeInteger(value)).toBe(true);
    expect(value).toBe(24 * 30 * 100_000 * 0.9 * ESTIMATE_SPACES_MAX);
  });
});

describe('roundPriceMinor', () => {
  it('rounds to the step, half up, and never to nothing', () => {
    expect(roundPriceMinor(245, 10)).toBe(250);
    expect(roundPriceMinor(244.9, 10)).toBe(240);
    expect(roundPriceMinor(1_849.5, 100)).toBe(1_800);
    expect(roundPriceMinor(1_850, 100)).toBe(1_900);
    expect(roundPriceMinor(3, 10)).toBe(10);
  });
});

describe('parseEstimateSpaces', () => {
  it('reads a whole number in range', () => {
    expect(parseEstimateSpaces('1')).toBe(1);
    expect(parseEstimateSpaces('7')).toBe(7);
    expect(parseEstimateSpaces(String(ESTIMATE_SPACES_MAX))).toBe(ESTIMATE_SPACES_MAX);
  });

  it('falls back to one for anything else', () => {
    for (const raw of [undefined, '', '0', '21', '-1', '2.5', '1e1', ' 3', 'abc', '007']) {
      expect(parseEstimateSpaces(raw)).toBe(1);
    }
  });
});

describe('schemas', () => {
  it('needs a known area', () => {
    expect(EarningsEstimateQuerySchema.safeParse({ area: 'kolonaki' }).success).toBe(true);
    expect(EarningsEstimateQuerySchema.safeParse({ area: 'atlantis' }).success).toBe(false);
    expect(EarningsEstimateQuerySchema.safeParse({}).success).toBe(false);
  });

  it('never carries fewer listings than the minimum, and the estimate says no count at all', () => {
    expect(EarningsEstimateSchema.safeParse(estimate).success).toBe(true);
    // Unlisted fields are dropped on the way out.
    expect(EarningsEstimateSchema.parse({ ...estimate, listings: 4 })).not.toHaveProperty(
      'listings',
    );
    const suggestion = {
      basis: 'nearby',
      listings: PRICE_INSIGHT_MIN_LISTINGS - 1,
      hourlyRate: eur(250),
      dailyMax: null,
    };
    expect(OwnerPriceSuggestionSchema.safeParse({ suggestion }).success).toBe(false);
    expect(
      OwnerPriceSuggestionSchema.safeParse({
        suggestion: { ...suggestion, listings: PRICE_INSIGHT_MIN_LISTINGS },
      }).success,
    ).toBe(true);
    expect(OwnerPriceSuggestionSchema.safeParse({ suggestion: null }).success).toBe(true);
  });

  it('keeps the booked minutes within a day, and to the half hour', () => {
    expect(
      EarningsEstimateSchema.safeParse({ ...estimate, bookedMinutesPerDay: 125 }).success,
    ).toBe(false);
    expect(
      EarningsEstimateSchema.safeParse({ ...estimate, bookedMinutesPerDay: 1441 }).success,
    ).toBe(false);
  });
});
