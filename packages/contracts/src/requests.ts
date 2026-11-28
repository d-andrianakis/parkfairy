import { z } from 'zod';

import { BookingModeSchema, MoneySchema } from './parking.js';
import { contractsRegistry } from './registry.js';
import { DECLINE_REASONS, REQUEST_END_REASONS } from './request-rules.js';
import { message, NAME_MAX_LENGTH } from './validation.js';

/**
 * Request-to-book (5A.8, #94–#97). On a listing set to `request`, a driver's payment is a card
 * authorisation (manual capture): the booking is `requested`, the space held for them, until the
 * listing's owners accept (the payment is captured and the booking `confirmed`) or decline (the
 * authorisation is called off; `declined`). Nobody answering by the deadline is a decline too,
 * `no_answer`. A decline or lapse moves no money.
 */

export * from './request-rules.js';

export const DeclineReasonSchema = z.enum(DECLINE_REASONS, message('declineReasonRequired'));

export const RequestEndReasonSchema = z.enum(REQUEST_END_REASONS).register(contractsRegistry, {
  id: 'RequestEndReason',
});

/** A booking's request, as its driver sees it; null on a booking that was never one. */
export const BookingRequestSchema = z
  .object({
    /** Until when the owners may answer; null before the card was authorised. */
    answerBy: z.iso.datetime().nullable(),
    /** When it was accepted or declined by an owner; null otherwise. */
    answeredAt: z.iso.datetime().nullable(),
    /** Why it ended without a booking; null while open or once accepted. */
    declineReason: RequestEndReasonSchema.nullable(),
  })
  .register(contractsRegistry, { id: 'BookingRequest' });
export type BookingRequest = z.infer<typeof BookingRequestSchema>;

export const OwnerBookingDeclineInputSchema = z
  .object({ reason: DeclineReasonSchema })
  .strict()
  .register(contractsRegistry, { id: 'OwnerBookingDeclineInput' });
export type OwnerBookingDeclineInput = z.infer<typeof OwnerBookingDeclineInputSchema>;

export const OwnerBookingModeInputSchema = z
  .object({ mode: BookingModeSchema })
  .strict()
  .register(contractsRegistry, { id: 'OwnerBookingModeInput' });
export type OwnerBookingModeInput = z.infer<typeof OwnerBookingModeInputSchema>;

export const OwnerBookingModeSchema = z
  .object({ mode: BookingModeSchema })
  .register(contractsRegistry, { id: 'OwnerBookingMode' });
export type OwnerBookingMode = z.infer<typeof OwnerBookingModeSchema>;

/** A request waiting for an answer, as the listing's owners see it: who, which car, by when. */
export const OwnerBookingRequestSchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    spaceLabel: z.string(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    /** The driver's account name: their own words, so isolate it (`<bdi>`). */
    driverName: z.string().max(NAME_MAX_LENGTH),
    vehiclePlate: z.string(),
    total: MoneySchema,
    answerBy: z.iso.datetime(),
  })
  .register(contractsRegistry, { id: 'OwnerBookingRequest' });
export type OwnerBookingRequest = z.infer<typeof OwnerBookingRequestSchema>;

/** Open requests shown at once; a listing with more shows the soonest due and says so. */
export const OWNER_REQUESTS_LIMIT = 50;

/** A listing's open requests, the one due soonest first. */
export const OwnerBookingRequestsSchema = z
  .object({
    requests: z.array(OwnerBookingRequestSchema).max(OWNER_REQUESTS_LIMIT),
    /** More are open than shown. */
    more: z.boolean(),
    /** How the listing takes bookings now (#94), so the page needn't read the whole listing. */
    bookingMode: BookingModeSchema,
    /** The asker may switch it: an owner or co-owner, not a manager (#94). */
    canSetMode: z.boolean(),
  })
  .register(contractsRegistry, { id: 'OwnerBookingRequests' });
export type OwnerBookingRequests = z.infer<typeof OwnerBookingRequestsSchema>;

/** The `code`s of a request's own refusals. */
export const REQUEST_ERROR_CODES = [
  /** The stay starts within REQUEST_MIN_LEAD_MINUTES: too soon to ask (a hold on a request listing). */
  'REQUEST_TOO_SOON',
  /** The driver has OPEN_REQUESTS_MAX open requests already. */
  'REQUEST_LIMIT',
  /** Accepting or declining one that isn't waiting any more: answered, withdrawn or lapsed. */
  'REQUEST_NOT_OPEN',
] as const;
export type RequestErrorCode = (typeof REQUEST_ERROR_CODES)[number];
