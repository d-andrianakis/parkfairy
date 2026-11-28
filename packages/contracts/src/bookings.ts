import { z } from 'zod';

import { EXTENSION_ERROR_CODES } from './extensions.js';
import { LocaleSchema } from './i18n.js';
import { OCCUPIED_ERROR_CODES, OccupiedReportSchema } from './occupied.js';
import {
  CancellationPolicySchema,
  checkStayWindow,
  isListingSlug,
  MoneySchema,
} from './parking.js';
import { CheckoutKindSchema, PaymentStatusSchema } from './payments.js';
import { isVehiclePlate } from './plates.js';
import { contractsRegistry } from './registry.js';
import { BookingRequestSchema, REQUEST_ERROR_CODES } from './requests.js';
import { message, NAME_MAX_LENGTH } from './validation.js';

export * from './plates.js';

/**
 * A booking's life. `held` keeps the space for HOLD_MINUTES; `confirmed` is booked; a hold that ran
 * out is `expired` and one the driver let go (or replaced with another) `released`; a booking
 * called off is `cancelled`. On a request listing (5A.8) a paid hold is `requested` until the
 * owners answer, and `declined` if they say no or nobody answers in time; a request the driver
 * withdraws is `released`. Only `held`, `requested` and `confirmed` take the space.
 */
export const BOOKING_STATUSES = [
  'held',
  'requested',
  'confirmed',
  'declined',
  'cancelled',
  'expired',
  'released',
] as const;
export const BookingStatusSchema = z.enum(BOOKING_STATUSES).register(contractsRegistry, {
  id: 'BookingStatus',
});
export type BookingStatus = z.infer<typeof BookingStatusSchema>;

/**
 * The statuses that take a space (Phase 5A, #86). The exclusion constraint `bookings_space_no_overlap`
 * (migration 0015), the index `bookings_taken_by_listing_idx` (0017) and every query that asks "is it
 * free?" mean exactly these, and a test holds the migrations to this list. A new status that must hold
 * a space (a request waiting for the owner, a renewal waiting to be charged) is added here, in a
 * migration that recreates both, and in `LAPSING_STATUSES` if it stops holding at `hold_expires_at`.
 */
export const BLOCKING_STATUSES = [
  'held',
  'requested',
  'confirmed',
] as const satisfies readonly BookingStatus[];

/**
 * Of those, the ones that stop taking the space when `hold_expires_at` passes, whether or not the
 * sweep has marked them yet: a hold's ten minutes, a request's deadline for an answer (5A.8). A
 * confirmed booking takes it until `blocked_until`.
 */
export const LAPSING_STATUSES = ['held', 'requested'] as const satisfies readonly BlockingStatus[];

export type BlockingStatus = (typeof BLOCKING_STATUSES)[number];

/** Who called a booking off. */
export const BOOKING_CANCELLERS = ['driver', 'owner'] as const;
export const BookingCancellerSchema = z.enum(BOOKING_CANCELLERS).register(contractsRegistry, {
  id: 'BookingCanceller',
});
export type BookingCanceller = z.infer<typeof BookingCancellerSchema>;

/** `K7M4-Q2ZD`: Crockford base32, so no I, L, O or U to misread. */
export const BOOKING_REFERENCE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

const instant = z.iso.datetime(message('dateInvalid'));

/**
 * Holds a space for the driver (decision #3): the listing, the space they picked (#9) and the
 * stay, under the same rules as a search.
 */
export const BookingHoldInputSchema = z
  .object({
    listing: z.string(message('invalid')).refine(isListingSlug, message('invalid')),
    spaceId: z.uuid(message('invalid')),
    start: instant,
    end: instant,
    /**
     * One of the driver's saved vehicles (5A.2): refused (`VEHICLE_DOES_NOT_FIT`) when the space is
     * smaller than it, and the one the booking page offers first.
     */
    vehicleId: z.uuid(message('invalid')).optional(),
  })
  .strict()
  .superRefine((input, ctx) => checkStayWindow(input, ctx))
  .register(contractsRegistry, { id: 'BookingHoldInput' });
export type BookingHoldInput = z.infer<typeof BookingHoldInputSchema>;

/**
 * Turns a hold into a booking. Until Phase 4 this stands in for paying (decision #33). The plate
 * is how the owner knows the car (#35); the API stores it normalized.
 */
export const BookingConfirmInputSchema = z
  .object({
    vehiclePlate: z
      .string(message('plateRequired'))
      .trim()
      // An empty field is "required" only, not also unreadable.
      .min(1, { message: message('plateRequired'), abort: true })
      .refine(isVehiclePlate, message('plateInvalid'))
      .optional(),
    /** A saved vehicle instead of a typed plate: its plate is the booking's (5A.2). */
    vehicleId: z.uuid(message('invalid')).optional(),
  })
  .strict()
  // One or the other, never both: two answers to "which car?" would leave the server to choose.
  .refine((input) => (input.vehiclePlate === undefined) !== (input.vehicleId === undefined), {
    message: message('plateRequired'),
    path: ['vehiclePlate'],
  })
  .register(contractsRegistry, { id: 'BookingConfirmInput' });
export type BookingConfirmInput = z.infer<typeof BookingConfirmInputSchema>;

/**
 * Calling a booking off. `expectedRefundMinor` is what the driver was told would come back: the
 * refund falls as the start nears, and a cancel that would give back less is refused instead
 * (`REFUND_CHANGED`), so nobody gets less than they agreed to.
 */
export const BookingCancelInputSchema = z
  .object({
    expectedRefundMinor: z.int(message('invalid')).nonnegative(message('invalid')).optional(),
    /**
     * Withdrawing a request still waiting (5A.8): refused (`REQUEST_NOT_OPEN`) if it is anything
     * else now, so a page left open after the owners accepted never cancels the booking instead.
     */
    withdraw: z.literal(true, message('invalid')).optional(),
  })
  .strict()
  .register(contractsRegistry, { id: 'BookingCancelInput' });
export type BookingCancelInput = z.infer<typeof BookingCancelInputSchema>;

export const BookingListingSchema = z
  .object({
    slug: z.string(),
    /** Null only if the owner has since emptied it, on a listing sent back to them. */
    name: z.string().nullable(),
    address: z.string().nullable(),
    contentLocale: LocaleSchema,
    timeZone: z.string(),
  })
  .register(contractsRegistry, { id: 'BookingListing' });

/** A booking this one is carried on by: it shows on the parent. */
export const BookingExtensionLinkSchema = z
  .object({
    id: z.uuid(),
    reference: z.string().regex(BOOKING_REFERENCE_PATTERN),
    status: BookingStatusSchema,
    end: z.iso.datetime(),
  })
  .register(contractsRegistry, { id: 'BookingExtensionLink' });
export type BookingExtensionLink = z.infer<typeof BookingExtensionLinkSchema>;

/** The booking an extension carries on from: its reference, and the car, so the form needn't ask again. */
export const BookingContinuesSchema = z
  .object({
    id: z.uuid(),
    reference: z.string().regex(BOOKING_REFERENCE_PATTERN),
    vehiclePlate: z.string().nullable(),
  })
  .register(contractsRegistry, { id: 'BookingContinues' });
export type BookingContinues = z.infer<typeof BookingContinuesSchema>;

/** A booking as its driver sees it. */
export const BookingSchema = z
  .object({
    id: z.uuid(),
    reference: z.string().regex(BOOKING_REFERENCE_PATTERN),
    status: BookingStatusSchema,
    listing: BookingListingSchema,
    spaceLabel: z.string(),
    /** The space itself, null once the owner removed it: what "book again" asks for (5A.2). */
    spaceId: z.uuid().nullable(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    /** Agreed when the space was held. */
    total: MoneySchema,
    /** The listing's policy when the space was held; a later change doesn't reach this booking. */
    cancellationPolicy: CancellationPolicySchema,
    /**
     * Until when a hold keeps the space; confirming works only until then (decision #37). On a
     * request waiting for its answer (5A.8), the answer's deadline.
     */
    holdExpiresAt: z.iso.datetime(),
    /** How many more times the hold may be kept for another HOLD_MINUTES. */
    holdExtensionsLeft: z.int().nonnegative(),
    vehiclePlate: z.string().nullable(),
    /** The saved vehicle it was held for, if that is still saved: the booking page offers it first. */
    vehicleId: z.uuid().nullable(),
    confirmedAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelledBy: BookingCancellerSchema.nullable(),
    /** After a cancellation: what the driver gets back (paid out from Phase 4). */
    refund: MoneySchema.nullable(),
    /** Confirmed and not started: what cancelling now would give back. Null otherwise. */
    refundIfCancelled: MoneySchema.nullable(),
    /** How a hold becomes a booking here: paying, or the stand-in press of a local run (#33). */
    checkout: CheckoutKindSchema,
    /** Its payment, once one was asked for: null before, and always where nothing is paid. */
    payment: PaymentStatusSchema.nullable(),
    /**
     * How to find and get into the space, as the owner has it now, in the language they wrote it in.
     * Only on a booking that stands, and only once cancelling would no longer give everything back
     * (a gate code can't be read and then refunded), until ARRIVAL_INSTRUCTIONS_HOURS_AFTER after it
     * ends: it can hold a gate code, so it is private to the driver who booked (5A.1).
     */
    arrivalInstructions: z.object({ text: z.string(), contentLocale: LocaleSchema }).nullable(),
    /**
     * When the instructions the owner left will appear, for a booking they can't be read on yet; null
     * when they are shown, or there are none.
     */
    arrivalInstructionsFrom: z.iso.datetime().nullable(),
    /** What the driver said of a car in their space, and what came of it (5A.4); null if nothing. */
    occupied: OccupiedReportSchema.nullable(),
    /** The stay has started, within `OCCUPIED_REPORT_MINUTES`, and nothing was reported yet. */
    canReportOccupied: z.boolean(),
    /** The stay is under way and no confirmed extension stands: it can be extended (5A.5). */
    canExtend: z.boolean(),
    /** The live booking that carries this one on, if any (5A.5): shown on the stay it extends. */
    extension: BookingExtensionLinkSchema.nullable(),
    /** The booking this one extends, if it does: its reference and car (5A.5). */
    continues: BookingContinuesSchema.nullable(),
    /** Made on a request listing (5A.8): where the owners' answer stands. Null for an instant one. */
    request: BookingRequestSchema.nullable(),
  })
  .register(contractsRegistry, { id: 'Booking' });

/** How long after a stay ends its arrival instructions stay readable. */
export const ARRIVAL_INSTRUCTIONS_HOURS_AFTER = 24;
export type Booking = z.infer<typeof BookingSchema>;

export const BOOKINGS_PAGE_SIZE = 20;
/** Pages past this aren't served: nobody reads that far, and an offset that deep costs a scan. */
export const BOOKINGS_MAX_PAGE = 50;

const page = z.coerce
  .number(message('invalid'))
  .int(message('invalid'))
  .min(1, message('invalid'))
  .max(BOOKINGS_MAX_PAGE, message('invalid'))
  .default(1);

/**
 * `upcoming`: confirmed and not over, holds still running, requests waiting for an answer. `past`:
 * the rest but lapsed holds, declined requests included.
 */
export const BOOKING_LISTS = ['upcoming', 'past'] as const;
export const BookingListQuerySchema = z
  .object({ when: z.enum(BOOKING_LISTS, message('invalid')).default('upcoming'), page })
  .register(contractsRegistry, { id: 'BookingListQuery' });
export type BookingListQuery = z.infer<typeof BookingListQuerySchema>;

export const BookingListSchema = z
  .object({
    bookings: z.array(BookingSchema).max(BOOKINGS_PAGE_SIZE),
    page: z.int().positive(),
    hasMore: z.boolean(),
  })
  .register(contractsRegistry, { id: 'BookingList' });
export type BookingList = z.infer<typeof BookingListSchema>;

/** A booking as the listing's owner sees it: who is coming, in which car (decision #35). */
export const OwnerBookingSchema = z
  .object({
    id: z.uuid(),
    reference: z.string().regex(BOOKING_REFERENCE_PATTERN),
    spaceLabel: z.string(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    /** The driver's account name: their own words, so isolate it (`<bdi>`). */
    driverName: z.string().max(NAME_MAX_LENGTH),
    vehiclePlate: z.string(),
    total: MoneySchema,
    /** Not started yet, so the owner can still call it off (with a full refund). */
    cancellable: z.boolean(),
  })
  .register(contractsRegistry, { id: 'OwnerBooking' });
export type OwnerBooking = z.infer<typeof OwnerBookingSchema>;

/**
 * A place in the owner's list of bookings: a booking's start (milliseconds since the epoch) and id,
 * the two that order the list. Opaque to clients, which only send back what a page gave them. A
 * place rather than a page number, so a page deep into a busy garage's year costs what the first
 * does, and a booking called off on an earlier page doesn't shift the rest (keyset paging).
 */
export const BOOKINGS_CURSOR_PATTERN =
  /^(\d{1,15})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export interface BookingsCursor {
  start: Date;
  id: string;
}

export const bookingsCursor = ({ start, id }: BookingsCursor) => `${start.getTime()}_${id}`;

/** 9999-12-31T23:59:59.999Z, the last instant Postgres reads as JavaScript writes it. */
const LAST_CURSOR_MS = 253_402_300_799_999;

/** The place a cursor names, or null for anything a page didn't give out. */
export function parseBookingsCursor(cursor: string): BookingsCursor | null {
  const found = BOOKINGS_CURSOR_PATTERN.exec(cursor);
  if (!found?.[1] || !found[2]) return null;
  const ms = Number(found[1]);
  // Past 9999 a date is written `+010000-…`, which Postgres refuses: a 500 for a made-up place.
  if (ms > LAST_CURSOR_MS) return null;
  return { start: new Date(ms), id: found[2] };
}

const cursor = z
  .string(message('invalid'))
  .refine((place) => parseBookingsCursor(place) !== null, message('invalid'));

/** The bookings `after` one place or `before` it; neither is the first page. */
export const OwnerBookingsQuerySchema = z
  .object({ after: cursor.optional(), before: cursor.optional() })
  .refine((query) => !(query.after && query.before), message('invalid'))
  .register(contractsRegistry, { id: 'OwnerBookingsQuery' });
export type OwnerBookingsQuery = z.infer<typeof OwnerBookingsQuerySchema>;

/** A listing's confirmed bookings that haven't ended, soonest first: the owner's bookings page. */
export const OwnerListingBookingsSchema = z
  .object({
    id: z.uuid(),
    name: z.string().nullable(),
    contentLocale: LocaleSchema,
    bookings: z.array(OwnerBookingSchema).max(BOOKINGS_PAGE_SIZE),
    /** `before` for the page ahead of this one, null on the first. */
    previous: z.string().regex(BOOKINGS_CURSOR_PATTERN).nullable(),
    /** `after` for the page that follows, null on the last. */
    next: z.string().regex(BOOKINGS_CURSOR_PATTERN).nullable(),
  })
  .register(contractsRegistry, { id: 'OwnerListingBookings' });
export type OwnerListingBookings = z.infer<typeof OwnerListingBookingsSchema>;

/** Every `code` a booking route answers with, for clients to translate. */
export const BOOKING_ERROR_CODES = [
  'BOOKING_UNAVAILABLE',
  'LISTING_NOT_FOUND',
  'SPACE_NOT_FOUND',
  'SPACE_TAKEN',
  'LISTING_CLOSED',
  'OWN_LISTING',
  'BOOKING_NOT_FOUND',
  'BOOKING_NOT_ACTIVE',
  'BOOKING_STARTED',
  'REFUND_CHANGED',
  'HOLD_LIMIT_REACHED',
  /** A saved vehicle named in a hold or a payment isn't the driver's, or was deleted (5A.2). */
  'VEHICLE_NOT_FOUND',
  /** The space is smaller than the saved vehicle (5A.2). */
  'VEHICLE_DOES_NOT_FIT',
  /** Stripe failed or was too slow paying for a hold; nothing was charged (Phase 4). */
  'PAYMENT_PROVIDER_ERROR',
  /** "Someone is in my space" (5A.4): the report's own refusals. */
  ...OCCUPIED_ERROR_CODES,
  /** Extending a stay under way (5A.5). */
  ...EXTENSION_ERROR_CODES,
  /** Request-to-book (5A.8). */
  ...REQUEST_ERROR_CODES,
] as const;
export type BookingErrorCode = (typeof BOOKING_ERROR_CODES)[number];
