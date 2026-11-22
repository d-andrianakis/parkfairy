import type { ParkingListingDetail } from '@parkfairy/api-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  loadEarningsEstimate,
  loadFeaturedListings,
  loadListing,
  loadSearchResults,
  lookupPlace,
} from './api.server';

vi.mock('server-only', () => ({}));
const cached = vi.hoisted(() => new Map<string, (...args: never[]) => unknown>());
vi.mock('next/cache', () => ({
  // What each cached loader runs, by its key, so a test can see what would be kept.
  unstable_cache: (fn: (...args: never[]) => unknown, key: string[]) => {
    cached.set(key.join('/'), fn);
    return fn;
  },
}));
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(request.headers) }));
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: <T>(fn: T) => fn, // no request scope in unit tests
}));

const api = vi.hoisted(() => ({
  findPlaces: vi.fn(),
  getFeaturedParking: vi.fn(),
  getEarningsEstimate: vi.fn(),
  searchParking: vi.fn(),
  getParkingListing: vi.fn(),
}));
vi.mock('@parkfairy/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@parkfairy/api-client')>()),
  ...api,
}));

const window = { start: '2026-11-02T07:00:00Z', end: '2026-11-02T09:00:00Z' };

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  request.headers = new Headers({ 'x-forwarded-for': '203.0.113.7' });
});

describe('loadFeaturedListings', () => {
  it('returns no listings, rather than failing the home page, when the API is down', async () => {
    api.getFeaturedParking.mockRejectedValue(new TypeError('fetch failed'));
    await expect(loadFeaturedListings()).resolves.toEqual([]);
  });
});

describe('loadEarningsEstimate', () => {
  const estimate = {
    windowDays: 90,
    bookedMinutesPerDay: 120,
    hourlyRate: { amountMinor: 300, currency: 'EUR' as const },
    commissionBps: 1000,
  };

  it('asks for the area, and passes an estimate or "too little" on', async () => {
    api.getEarningsEstimate.mockResolvedValue({ data: { estimate } });
    await expect(loadEarningsEstimate('kolonaki')).resolves.toEqual(estimate);
    expect(api.getEarningsEstimate).toHaveBeenCalledWith(
      expect.objectContaining({ query: { area: 'kolonaki' } }),
    );
    api.getEarningsEstimate.mockResolvedValue({ data: { estimate: null } });
    await expect(loadEarningsEstimate('kolonaki')).resolves.toBeNull();
  });

  it('says "unavailable" when the API fails, and keeps no such answer in the cache', async () => {
    api.getEarningsEstimate.mockResolvedValue({ data: undefined, error: { code: 'X' } });
    await expect(loadEarningsEstimate('kolonaki')).resolves.toBe('unavailable');
    api.getEarningsEstimate.mockRejectedValue(new TypeError('fetch failed'));
    await expect(loadEarningsEstimate('kolonaki')).resolves.toBe('unavailable');
    // The cached function itself throws, so Next keeps nothing for the hour.
    api.getEarningsEstimate.mockResolvedValue({ data: undefined });
    const inner = cached.get('earnings-estimate') as unknown as (area: string) => Promise<unknown>;
    await expect(inner('kolonaki')).rejects.toThrow();
  });
});

describe('loadSearchResults', () => {
  it('passes the visitor’s address on (per-visitor rate limits) and no cookies', async () => {
    api.searchParking.mockResolvedValue({ data: { ...window, results: [] } });
    await loadSearchResults('syntagma', undefined, undefined, window.start, window.end);
    const [options] = api.searchParking.mock.calls[0] as [Record<string, unknown>];
    expect(options.headers).toEqual({ 'x-forwarded-for': '203.0.113.7' });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options).not.toHaveProperty('credentials');
  });

  it('sends the filters as lists and numbers, and leaves them out when there are none (5A.1)', async () => {
    api.searchParking.mockResolvedValue({ data: { ...window, results: [] } });
    await loadSearchResults(
      'syntagma',
      undefined,
      undefined,
      window.start,
      window.end,
      'covered,evCharging',
      'cctv',
      190,
      450,
      undefined,
    );
    const [filtered] = api.searchParking.mock.calls[0] as [{ query: Record<string, unknown> }];
    expect(filtered.query).toMatchObject({
      features: ['covered', 'evCharging'],
      security: ['cctv'],
      vehicleHeightCm: 190,
      vehicleLengthCm: 450,
    });
    expect(filtered.query.vehicleWidthCm).toBeUndefined();

    api.searchParking.mockClear();
    await loadSearchResults('syntagma', undefined, undefined, window.start, window.end, '', '');
    const [plain] = api.searchParking.mock.calls[0] as [{ query: Record<string, unknown> }];
    expect(plain.query.features).toBeUndefined();
    expect(plain.query.security).toBeUndefined();
  });

  it('sends no forwarding header when the request has none', async () => {
    request.headers = new Headers();
    api.searchParking.mockResolvedValue({ data: { ...window, results: [] } });
    await loadSearchResults('syntagma', undefined, undefined, window.start, window.end);
    const [options] = api.searchParking.mock.calls[0] as [Record<string, unknown>];
    expect(options.headers).toEqual({});
  });

  it('returns null when the API fails or answers with an error', async () => {
    api.searchParking.mockResolvedValue({ data: undefined, error: { statusCode: 429 } });
    await expect(
      loadSearchResults('syntagma', undefined, undefined, window.start, window.end),
    ).resolves.toBeNull();
    api.searchParking.mockRejectedValue(new DOMException('timeout', 'TimeoutError'));
    await expect(
      loadSearchResults('syntagma', undefined, undefined, window.start, window.end),
    ).resolves.toBeNull();
  });
});

describe('lookupPlace', () => {
  const place = { label: 'Ermou 10, Athens', latitude: 37.97, longitude: 23.73 };

  it('takes the best match, asked in the page language for this visitor', async () => {
    api.findPlaces.mockResolvedValue({ data: { places: [place, { ...place, label: 'Other' }] } });
    await expect(lookupPlace('Ermou 10', 'en')).resolves.toEqual(place);
    const [options] = api.findPlaces.mock.calls[0] as [Record<string, unknown>];
    expect(options.query).toEqual({ q: 'Ermou 10', locale: 'en' });
    expect(options.headers).toEqual({ 'x-forwarded-for': '203.0.113.7' });
  });

  it('tells nothing found from address search being unavailable', async () => {
    api.findPlaces.mockResolvedValue({ data: { places: [] } });
    await expect(lookupPlace('Xyzzy', 'el')).resolves.toBe('not-found');
    api.findPlaces.mockResolvedValue({ data: undefined, error: { code: 'PLACES_UNAVAILABLE' } });
    await expect(lookupPlace('Ermou', 'el')).resolves.toBe('unavailable');
    api.findPlaces.mockRejectedValue(new DOMException('timeout', 'TimeoutError'));
    await expect(lookupPlace('Ermou', 'el')).resolves.toBe('unavailable');
  });
});

describe('loadListing', () => {
  it('returns the listing, asking for the window only when both ends are given', async () => {
    api.getParkingListing.mockResolvedValue({
      data: { slug: 'demo' } as ParkingListingDetail,
      response: new Response(null, { status: 200 }),
    });
    await expect(loadListing('demo', window.start, window.end)).resolves.toEqual({ slug: 'demo' });
    expect(api.getParkingListing).toHaveBeenCalledWith(
      expect.objectContaining({ path: { slug: 'demo' }, query: window }),
    );
    await loadListing('demo', window.start, undefined);
    expect(api.getParkingListing).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: undefined }),
    );
  });

  it('passes the visitor’s address on, like search', async () => {
    api.getParkingListing.mockResolvedValue({
      data: { slug: 'demo' } as ParkingListingDetail,
      response: new Response(null, { status: 200 }),
    });
    await loadListing('demo', undefined, undefined);
    expect(api.getParkingListing).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { 'x-forwarded-for': '203.0.113.7' } }),
    );
  });

  it('tells "not found" (404, or a malformed slug never sent) from "unavailable"', async () => {
    api.getParkingListing.mockResolvedValue({
      data: undefined,
      response: new Response(null, { status: 404 }),
    });
    await expect(loadListing('gone', undefined, undefined)).resolves.toBe('not-found');

    api.getParkingListing.mockResolvedValue({
      data: undefined,
      response: new Response(null, { status: 500 }),
    });
    await expect(loadListing('demo', undefined, undefined)).resolves.toBe('unavailable');

    api.getParkingListing.mockRejectedValue(new TypeError('fetch failed'));
    await expect(loadListing('demo', undefined, undefined)).resolves.toBe('unavailable');

    api.getParkingListing.mockClear();
    await expect(loadListing('..', undefined, undefined)).resolves.toBe('not-found');
    expect(api.getParkingListing).not.toHaveBeenCalled();
  });
});
