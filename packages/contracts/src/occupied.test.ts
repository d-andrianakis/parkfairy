import { describe, expect, it } from 'vitest';

import { BOOKING_ERROR_CODES, BookingSchema } from './bookings.js';
import {
  canReportOccupied,
  OCCUPIED_ERROR_CODES,
  OCCUPIED_OUTCOMES,
  OCCUPIED_REPORT_MINUTES,
  OccupiedReportSchema,
} from './occupied.js';
import { OwnerBookingListItemSchema } from './owner-booking-list.js';

const MINUTE_MS = 60_000;
const starts = new Date('2026-12-10T08:00:00.000Z');
const confirmed = {
  status: 'confirmed',
  startsAt: starts,
  endsAt: new Date(starts.getTime() + 3 * 60 * MINUTE_MS),
  occupiedReportedAt: null,
  continuesBookingId: null,
};
const minutesAfter = (minutes: number) => new Date(starts.getTime() + minutes * MINUTE_MS);

describe('canReportOccupied (5A.4)', () => {
  it('opens when the stay starts and closes an hour after', () => {
    expect(canReportOccupied(confirmed, minutesAfter(-1))).toBe(false);
    expect(canReportOccupied(confirmed, minutesAfter(0))).toBe(true);
    expect(canReportOccupied(confirmed, minutesAfter(OCCUPIED_REPORT_MINUTES))).toBe(true);
    expect(
      canReportOccupied(confirmed, new Date(minutesAfter(OCCUPIED_REPORT_MINUTES).getTime() + 1)),
    ).toBe(false);
  });

  it('is for a confirmed booking only, and once', () => {
    const now = minutesAfter(10);
    for (const status of ['held', 'cancelled', 'expired', 'released']) {
      expect(canReportOccupied({ ...confirmed, status }, now)).toBe(false);
    }
    expect(canReportOccupied({ ...confirmed, occupiedReportedAt: now }, now)).toBe(false);
  });

  it('closes with the stay when that is shorter than the window', () => {
    const short = { ...confirmed, endsAt: minutesAfter(30) };
    expect(canReportOccupied(short, minutesAfter(29))).toBe(true);
    expect(canReportOccupied(short, minutesAfter(30))).toBe(false);
    expect(canReportOccupied(short, minutesAfter(40))).toBe(false);
  });

  it('is not for an extension of another stay', () => {
    const extension = { ...confirmed, continuesBookingId: 'a0a0a0a0-0000-4000-8000-000000000001' };
    expect(canReportOccupied(extension, minutesAfter(5))).toBe(false);
  });

  it('is an hour, as the product reads #88', () => {
    expect(OCCUPIED_REPORT_MINUTES).toBe(60);
  });
});

describe('the occupied report', () => {
  it('knows two outcomes and parses a report', () => {
    expect(OCCUPIED_OUTCOMES).toEqual(['moved', 'refunded']);
    expect(
      OccupiedReportSchema.parse({
        reportedAt: '2026-12-10T08:10:00.000Z',
        outcome: 'moved',
        fromSpaceLabel: 'A1',
      }),
    ).toMatchObject({ outcome: 'moved' });
    expect(() =>
      OccupiedReportSchema.parse({
        reportedAt: '2026-12-10T08:10:00.000Z',
        outcome: 'swapped',
        fromSpaceLabel: 'A1',
      }),
    ).toThrow();
  });

  it('is on the driver’s booking and the owner’s list, always present (null when nothing happened)', () => {
    expect(Object.keys(BookingSchema.shape)).toEqual(
      expect.arrayContaining(['occupied', 'canReportOccupied']),
    );
    expect(Object.keys(OwnerBookingListItemSchema.shape)).toContain('occupied');
    expect(BookingSchema.shape.occupied.safeParse(undefined).success).toBe(false);
  });

  it('adds its refusals to the booking routes’ codes', () => {
    for (const code of OCCUPIED_ERROR_CODES) expect(BOOKING_ERROR_CODES).toContain(code);
  });
});
