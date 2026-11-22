import { describe, expect, it } from 'vitest';

import { BOOKING_ERROR_CODES, BookingSchema } from './bookings.js';
import {
  BookingExtendInputSchema,
  BookingExtensionSchema,
  canExtendStay,
  EXTENSION_ERROR_CODES,
  EXTENSION_MINUTES,
} from './extensions.js';

const MINUTE_MS = 60_000;
const starts = new Date('2026-12-10T08:00:00.000Z');
const ends = new Date('2026-12-10T10:00:00.000Z');
const stay = { status: 'confirmed', startsAt: starts, endsAt: ends };

describe('canExtendStay (5A.5)', () => {
  it('is for a confirmed stay that has begun and is not over', () => {
    expect(canExtendStay(stay, new Date(starts.getTime() - 1))).toBe(false);
    expect(canExtendStay(stay, starts)).toBe(true);
    expect(canExtendStay(stay, new Date(ends.getTime() - 1))).toBe(true);
    expect(canExtendStay(stay, ends)).toBe(false);
  });

  it('is for no other kind of booking', () => {
    const now = new Date(starts.getTime() + 10 * MINUTE_MS);
    for (const status of ['held', 'cancelled', 'expired', 'released']) {
      expect(canExtendStay({ ...stay, status }, now)).toBe(false);
    }
  });
});

describe('the extension input', () => {
  it('takes only the times offered, whole minutes', () => {
    for (const minutes of EXTENSION_MINUTES) {
      expect(BookingExtendInputSchema.safeParse({ minutes }).success).toBe(true);
    }
    for (const minutes of [0, -30, 15, 45, 90, 480, 30.5, '60', null, undefined]) {
      expect(BookingExtendInputSchema.safeParse({ minutes }).success, String(minutes)).toBe(false);
    }
  });

  it('never takes the booking to carry on from: the server finds it', () => {
    expect(
      BookingExtendInputSchema.safeParse({
        minutes: 60,
        continuesBookingId: 'a0a0a0a0-0000-4000-8000-000000000001',
      }).success,
    ).toBe(false);
  });

  it('offers steps of half an hour, and no more than four', () => {
    expect(EXTENSION_MINUTES.every((minutes) => minutes % 30 === 0)).toBe(true);
    expect(EXTENSION_MINUTES).toHaveLength(4);
  });
});

describe('what a booking says of extensions', () => {
  it('carries the options with a price and why one is out', () => {
    const parsed = BookingExtensionSchema.parse({
      start: ends.toISOString(),
      options: [
        {
          minutes: 30,
          end: new Date(ends.getTime() + 30 * MINUTE_MS).toISOString(),
          total: { amountMinor: 100, currency: 'EUR' },
          unavailable: null,
        },
        {
          minutes: 60,
          end: new Date(ends.getTime() + 60 * MINUTE_MS).toISOString(),
          total: { amountMinor: 200, currency: 'EUR' },
          unavailable: 'taken',
        },
      ],
    });
    expect(parsed.options.map((option) => option.unavailable)).toEqual([null, 'taken']);
    expect(
      BookingExtensionSchema.safeParse({
        start: ends.toISOString(),
        options: [
          {
            minutes: 30,
            end: ends.toISOString(),
            total: { amountMinor: 100, currency: 'EUR' },
            unavailable: 'sold-out',
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('is on the driver’s booking as three fields that are always there', () => {
    expect(Object.keys(BookingSchema.shape)).toEqual(
      expect.arrayContaining(['canExtend', 'extension', 'continues']),
    );
    expect(BookingSchema.shape.extension.safeParse(undefined).success).toBe(false);
    expect(BookingSchema.shape.continues.safeParse(undefined).success).toBe(false);
  });

  it('adds its refusals to the booking routes’ codes', () => {
    for (const code of EXTENSION_ERROR_CODES) expect(BOOKING_ERROR_CODES).toContain(code);
  });
});
