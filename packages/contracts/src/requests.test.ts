import { describe, expect, it } from 'vitest';

import { BLOCKING_STATUSES, BOOKING_ERROR_CODES, LAPSING_STATUSES } from './bookings.js';
import { ParkingSearchQuerySchema } from './parking.js';
import { PAYMENT_STATUSES } from './payments.js';
import {
  DECLINE_REASONS,
  OwnerBookingDeclineInputSchema,
  OwnerBookingModeInputSchema,
  REQUEST_END_REASONS,
  REQUEST_ERROR_CODES,
  REQUEST_MIN_ANSWER_MINUTES,
  requestLeadIsEnough,
} from './requests.js';

const at = new Date('2026-12-01T09:00:00.000Z');

describe('requestLeadIsEnough', () => {
  it('allows a stay 30 minutes off, not 29', () => {
    expect(requestLeadIsEnough(at, new Date(at.getTime() + 30 * 60_000))).toBe(true);
    expect(requestLeadIsEnough(at, new Date(at.getTime() + 29 * 60_000))).toBe(false);
  });

  it('asks less when the card is paid for, but still enough to answer', () => {
    const in20 = new Date(at.getTime() + 20 * 60_000);
    expect(requestLeadIsEnough(at, in20)).toBe(false);
    expect(requestLeadIsEnough(at, in20, REQUEST_MIN_ANSWER_MINUTES)).toBe(true);
    expect(
      requestLeadIsEnough(at, new Date(at.getTime() + 14 * 60_000), REQUEST_MIN_ANSWER_MINUTES),
    ).toBe(false);
  });
});

describe('the statuses of a request', () => {
  it('takes the space while it waits, until its deadline', () => {
    expect(BLOCKING_STATUSES).toContain('requested');
    expect(LAPSING_STATUSES).toContain('requested');
    expect(BLOCKING_STATUSES).not.toContain('declined');
  });

  it('has an authorised payment that is not money in', () => {
    expect(PAYMENT_STATUSES).toContain('authorized');
  });

  it('answers with codes the clients translate', () => {
    for (const code of REQUEST_ERROR_CODES) expect(BOOKING_ERROR_CODES).toContain(code);
  });
});

describe('OwnerBookingDeclineInputSchema', () => {
  it('takes one of the set reasons (#96)', () => {
    for (const reason of DECLINE_REASONS) {
      expect(OwnerBookingDeclineInputSchema.parse({ reason })).toEqual({ reason });
    }
  });

  it('refuses the reasons only the system gives, free text and a missing one', () => {
    for (const reason of REQUEST_END_REASONS.filter(
      (kept) => !(DECLINE_REASONS as readonly string[]).includes(kept),
    )) {
      expect(OwnerBookingDeclineInputSchema.safeParse({ reason }).success).toBe(false);
    }
    expect(
      OwnerBookingDeclineInputSchema.safeParse({ reason: 'I just don’t want to' }).success,
    ).toBe(false);
    const missing = OwnerBookingDeclineInputSchema.safeParse({});
    expect(missing.error?.issues[0]?.message).toBe('declineReasonRequired');
    expect(OwnerBookingDeclineInputSchema.safeParse({ reason: 'other', note: 'hi' }).success).toBe(
      false,
    );
  });
});

describe('BookingCancelInputSchema withdraw', () => {
  it('takes true or nothing', async () => {
    const { BookingCancelInputSchema } = await import('./bookings.js');
    expect(BookingCancelInputSchema.parse({ withdraw: true })).toEqual({ withdraw: true });
    expect(BookingCancelInputSchema.parse({})).toEqual({});
    expect(BookingCancelInputSchema.safeParse({ withdraw: false }).success).toBe(false);
  });
});

describe('OwnerBookingModeInputSchema', () => {
  it('takes instant or request, nothing else', () => {
    expect(OwnerBookingModeInputSchema.parse({ mode: 'request' })).toEqual({ mode: 'request' });
    expect(OwnerBookingModeInputSchema.parse({ mode: 'instant' })).toEqual({ mode: 'instant' });
    expect(OwnerBookingModeInputSchema.safeParse({ mode: 'auto' }).success).toBe(false);
  });
});

describe('the instant-only search filter (#97)', () => {
  const base = {
    area: 'syntagma',
    start: '2026-12-01T10:00:00.000Z',
    end: '2026-12-01T12:00:00.000Z',
  };

  it('is off when absent or blank, on for true', () => {
    expect(ParkingSearchQuerySchema.parse(base).instant).toBeUndefined();
    expect(ParkingSearchQuerySchema.parse({ ...base, instant: '' }).instant).toBeUndefined();
    expect(ParkingSearchQuerySchema.parse({ ...base, instant: 'true' }).instant).toBe('true');
  });

  it('refuses anything else', () => {
    expect(ParkingSearchQuerySchema.safeParse({ ...base, instant: 'yes' }).success).toBe(false);
  });
});
