import type { Database } from '@parkfairy/database';
import { describe, expect, it, vi } from 'vitest';

import { PriceInsightsService } from './price-insights.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A database whose every statement answers no rows, or fails while `failing` says so. */
function fakeDb() {
  const state = { failing: false };
  const execute = vi.fn(() =>
    state.failing ? Promise.reject(new Error('down')) : Promise.resolve({ rows: [] }),
  );
  return { db: { execute } as unknown as Database, execute, state };
}

describe('PriceInsightsService.estimate', () => {
  it('asks the database once per area and day, whoever asks', async () => {
    const { db, execute } = fakeDb();
    const insights = new PriceInsightsService(db);
    const midnight = Date.UTC(2026, 10, 22);
    const now = midnight + 12 * 60 * 60 * 1000;
    await Promise.all([insights.estimate('kolonaki', now), insights.estimate('kolonaki', now)]);
    // One statement, once; never the city's.
    expect(execute).toHaveBeenCalledTimes(1);
    await insights.estimate('kolonaki', midnight + DAY_MS - 1);
    expect(execute).toHaveBeenCalledTimes(1);
    await insights.estimate('syntagma', now);
    expect(execute).toHaveBeenCalledTimes(2);
    await insights.estimate('kolonaki', midnight + DAY_MS);
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('keeps no failure: the next visitor asks again', async () => {
    const { db, execute, state } = fakeDb();
    const insights = new PriceInsightsService(db);
    state.failing = true;
    await expect(insights.estimate('kolonaki', 0)).rejects.toThrow('down');
    state.failing = false;
    await expect(insights.estimate('kolonaki', 0)).resolves.toBeNull();
    expect(execute).toHaveBeenCalledTimes(2);
  });
});

describe('PriceInsightsService.suggest', () => {
  it('asks nothing for a listing with neither a pin nor an area', async () => {
    const { db, execute } = fakeDb();
    const insights = new PriceInsightsService(db);
    const subject = { id: 'x', location: null, areaId: null, currency: 'EUR' };
    await expect(insights.suggest(subject)).resolves.toBeNull();
    expect(execute).not.toHaveBeenCalled();
  });
});
