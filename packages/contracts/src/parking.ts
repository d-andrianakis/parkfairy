import { z } from 'zod';

import { AREA_IDS, AreaIdSchema } from './areas.js';
import { DEFAULT_TIME_ZONE, LocaleSchema } from './i18n.js';
import { contractsRegistry } from './registry.js';
import { wallClockMs } from './time.js';
import {
  MAX_BOOKING_DAYS,
  MAX_START_AHEAD_DAYS,
  message,
  SIZE_MESSAGES,
  SPACE_LIMITS_CM,
  type SpaceDimension,
} from './validation.js';

/** Bookings and searches move in half-hour steps. Athens' UTC offset is whole hours, so
 * local :00/:30 boundaries are UTC :00/:30 boundaries too. */
export const BOOKING_STEP_MINUTES = 30;
export const MIN_BOOKING_MINUTES = 30;
const DAY_MS = 24 * 60 * 60_000;
const STEP_MS = BOOKING_STEP_MINUTES * 60_000;

/** Listing URL keys: lowercase words joined by single hyphens. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const LISTING_LIMITS = {
  slug: 80,
  name: 120,
  address: 200,
  description: 2000,
  spaceLabel: 20,
  /** How to find and get into the space: private to a driver with a booking (5A.1). */
  arrivalInstructions: 1000,
} as const;

/** A space limit or a vehicle size in centimetres, within what a car park can hold. */
export const spaceSizeCm = (dimension: SpaceDimension) =>
  z
    .int(message(SIZE_MESSAGES[dimension]))
    .min(SPACE_LIMITS_CM[dimension].min, message(SIZE_MESSAGES[dimension]))
    .max(SPACE_LIMITS_CM[dimension].max, message(SIZE_MESSAGES[dimension]));

/** A listing's life. Drafts and listings sent back may be incomplete; the rest may not. */
export const LISTING_STATUSES = [
  'draft',
  'in_review',
  'changes_requested',
  'published',
  'suspended',
] as const;
export const ListingStatusSchema = z.enum(LISTING_STATUSES).register(contractsRegistry, {
  id: 'ListingStatus',
});
export type ListingStatus = z.infer<typeof ListingStatusSchema>;

/** Zones listings may use. Athens only until listings outside Greece exist: the web app shows
 * and parses times in DEFAULT_TIME_ZONE. */
export const SUPPORTED_TIME_ZONES = [DEFAULT_TIME_ZONE] as const;

export function isListingSlug(value: string): boolean {
  return value.length <= LISTING_LIMITS.slug && SLUG_PATTERN.test(value);
}

/** How far from the chosen area (or the driver's position) search looks. */
export const SEARCH_RADIUS_METERS = 5000;

export const CURRENCIES = ['EUR'] as const;
export const CurrencySchema = z.enum(CURRENCIES).register(contractsRegistry, {
  id: 'Currency',
  description: 'ISO 4217 currency code.',
});

export const MoneySchema = z
  .object({
    /** Integer minor units (cents). */
    amountMinor: z.int().nonnegative(),
    currency: CurrencySchema,
  })
  .register(contractsRegistry, { id: 'Money' });
export type Money = z.infer<typeof MoneySchema>;

export const PARKING_FEATURES = ['covered', 'evCharging', 'accessible'] as const;
export const ParkingFeatureSchema = z.enum(PARKING_FEATURES).register(contractsRegistry, {
  id: 'ParkingFeature',
});
export type ParkingFeature = z.infer<typeof ParkingFeatureSchema>;

/** What a whole listing offers for the safety of a car left there (5A.1): a driver filters on these. */
export const SECURITY_FEATURES = ['cctv', 'lit', 'gated'] as const;
export const SecurityFeatureSchema = z.enum(SECURITY_FEATURES).register(contractsRegistry, {
  id: 'SecurityFeature',
  description: 'cctv: cameras cover it. lit: lit at night. gated: entry through a gate or barrier.',
});
export type SecurityFeature = z.infer<typeof SecurityFeatureSchema>;

/** Start of the half-hour slot containing `now`: searches may begin there, not earlier. */
export function currentSlotStart(now: number = Date.now()): number {
  return Math.floor(now / STEP_MS) * STEP_MS;
}

interface Window {
  start?: string | undefined;
  end?: string | undefined;
}

/**
 * Shared rules for a parking window [start, end), for search, the listing page and a booking.
 * Issue messages are catalog keys.
 */
export function checkStayWindow(window: Window, ctx: z.RefinementCtx) {
  if (!window.start || !window.end) return;
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  if (Number.isNaN(start) || Number.isNaN(end)) return; // already reported as dateInvalid
  if (start % STEP_MS !== 0) {
    ctx.addIssue({ code: 'custom', path: ['start'], message: message('timeNotOnStep') });
  }
  if (end % STEP_MS !== 0) {
    ctx.addIssue({ code: 'custom', path: ['end'], message: message('timeNotOnStep') });
  }
  const slot = currentSlotStart();
  if (start < slot) {
    ctx.addIssue({ code: 'custom', path: ['start'], message: message('startInPast') });
  } else if (start > slot + MAX_START_AHEAD_DAYS * DAY_MS) {
    ctx.addIssue({ code: 'custom', path: ['start'], message: message('startTooFar') });
    return; // the end is meaningless that far out; keep the API away from such dates
  }
  // The 30-day limit is read on the Athens wall clock, so a 30-day stay across the autumn
  // DST change (30 days + 1 hour of real time) is still 30 days.
  const wallDuration =
    wallClockMs(new Date(end), DEFAULT_TIME_ZONE) - wallClockMs(new Date(start), DEFAULT_TIME_ZONE);
  if (end <= start) {
    ctx.addIssue({ code: 'custom', path: ['end'], message: message('endBeforeStart') });
  } else if (
    // NaN (unreadable far-future date) fails the wall-clock check; real time backs it up.
    !(wallDuration <= MAX_BOOKING_DAYS * DAY_MS) ||
    end - start > (MAX_BOOKING_DAYS + 1) * DAY_MS
  ) {
    ctx.addIssue({ code: 'custom', path: ['end'], message: message('durationTooLong') });
  }
}

const instant = z.iso.datetime(message('dateInvalid'));
const coordinate = (limit: number) =>
  z.coerce
    .number(message('invalid'))
    .min(-limit, message('invalid'))
    .max(limit, message('invalid'));

/**
 * A list in a query string: `?features=a&features=b`, `?features=a,b` or one value, without
 * duplicates. Anything else is left for the schema to refuse.
 */
const listParam = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (value) => {
      if (value === undefined || value === '') return undefined;
      const items = (Array.isArray(value) ? value : [value]).flatMap((entry: unknown) =>
        typeof entry === 'string' ? entry.split(',') : [entry],
      );
      const unique = [...new Set(items.filter((entry) => entry !== ''))];
      return unique.length > 0 ? unique : undefined;
    },
    z
      .array(item)
      .max(SECURITY_FEATURES.length + PARKING_FEATURES.length)
      .optional(),
  );

/** A vehicle's size in a query string; a blank field is no size. */
const vehicleSize = (dimension: SpaceDimension) =>
  z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number(message('invalid')).pipe(spaceSizeCm(dimension)).optional(),
  );

export const ParkingSearchQuerySchema = z
  .object({
    area: z.enum(AREA_IDS, message('invalid')).optional(),
    latitude: coordinate(90).optional(),
    longitude: coordinate(180).optional(),
    start: instant,
    end: instant,
    /** Spaces must have all of these; one free space with all of them is enough (5A.1). */
    features: listParam(ParkingFeatureSchema),
    /** The listing must have all of these. */
    security: listParam(SecurityFeatureSchema),
    /** The driver's vehicle: spaces with a stated limit below it are left out. */
    vehicleHeightCm: vehicleSize('height'),
    vehicleLengthCm: vehicleSize('length'),
    vehicleWidthCm: vehicleSize('width'),
    /** Only listings that book at once, not on request (5A.8, #97). */
    instant: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.enum(['true'], message('invalid')).optional(),
    ),
  })
  .superRefine((query, ctx) => {
    const hasPosition = query.latitude !== undefined && query.longitude !== undefined;
    if (!query.area && !hasPosition) {
      ctx.addIssue({ code: 'custom', path: ['area'], message: message('locationRequired') });
    }
    checkStayWindow(query, ctx);
  });
export type ParkingSearchQuery = z.infer<typeof ParkingSearchQuerySchema>;

/** Optional window on a listing page: both ends or neither. */
export const ParkingListingQuerySchema = z
  .object({ start: instant.optional(), end: instant.optional() })
  .superRefine((query, ctx) => {
    if (Boolean(query.start) !== Boolean(query.end)) {
      ctx.addIssue({ code: 'custom', path: ['end'], message: message('invalid') });
    }
    checkStayWindow(query, ctx);
  });
export type ParkingListingQuery = z.infer<typeof ParkingListingQuerySchema>;

/** Widths each photo is stored at; pages pick one with `srcset`. */
export const PHOTO_WIDTHS = [480, 960, 1600] as const;

export const ListingPhotoSchema = z
  .object({
    /** Content hash: names the stored files, so they can be cached for ever. */
    key: z.string().regex(/^[0-9a-f]{32}$/),
    /** Size of the largest stored file. */
    width: z.int().positive(),
    height: z.int().positive(),
    /** Text alternative in the listing's language; null falls back to a generated one. */
    alt: z.string().nullable(),
    /** Dominant colour, painted while the photo loads. */
    color: z.string().regex(/^#[0-9a-f]{6}$/),
  })
  .register(contractsRegistry, { id: 'ListingPhoto' });
export type ListingPhoto = z.infer<typeof ListingPhotoSchema>;

/** Where the browser finds a stored photo: same origin, so the CSP stays as it is. */
export function photoUrl(key: string, width: (typeof PHOTO_WIDTHS)[number]): string {
  return `/api/v1/media/photos/${key}/${width}.webp`;
}

/** How a listing takes bookings: at once, or once its owners accept (#94). */
export const BOOKING_MODES = ['instant', 'request'] as const;
export const BookingModeSchema = z
  .enum(BOOKING_MODES, message('invalid'))
  .register(contractsRegistry, { id: 'BookingMode' });
export type BookingMode = z.infer<typeof BookingModeSchema>;

export const ParkingListingSummarySchema = z
  .object({
    slug: z.string(),
    name: z.string(),
    address: z.string(),
    area: AreaIdSchema,
    /** Language the owner wrote name, address and description in (mark up with `lang`). */
    contentLocale: LocaleSchema,
    /** The listing's rate, or the cheapest space's when `spacePricesVary`. */
    hourlyRate: MoneySchema,
    /** Most a single day (24 h) can cost, if the owner caps it. */
    dailyMax: MoneySchema.nullable(),
    /** Spaces cost different amounts, so prices read "from". */
    spacePricesVary: z.boolean(),
    features: z.array(ParkingFeatureSchema),
    /** What the whole listing offers for the car's safety (5A.1). */
    security: z.array(SecurityFeatureSchema),
    spaceCount: z.int().nonnegative(),
    coverPhoto: ListingPhotoSchema.nullable(),
    /** Booked at once, or on the owners' answer within a day (5A.8, #97). */
    bookingMode: BookingModeSchema,
  })
  .register(contractsRegistry, { id: 'ParkingListingSummary' });
export type ParkingListingSummary = z.infer<typeof ParkingListingSummarySchema>;

export const FeaturedParkingResponseSchema = z
  .object({ listings: z.array(ParkingListingSummarySchema) })
  .register(contractsRegistry, { id: 'FeaturedParkingResponse' });
export type FeaturedParkingResponse = z.infer<typeof FeaturedParkingResponseSchema>;

export const ParkingSearchResultSchema = ParkingListingSummarySchema.extend({
  /** Where to put its pin on the results map; the listing page shows the same point. */
  latitude: z.number(),
  longitude: z.number(),
  distanceMeters: z.int().nonnegative(),
  /** Spaces free for the whole window. */
  freeSpaces: z.int().nonnegative(),
  /** For the cheapest free space. */
  total: MoneySchema,
}).register(contractsRegistry, { id: 'ParkingSearchResult' });
export type ParkingSearchResult = z.infer<typeof ParkingSearchResultSchema>;

export const ParkingSearchResponseSchema = z
  .object({
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    results: z.array(ParkingSearchResultSchema),
  })
  .register(contractsRegistry, { id: 'ParkingSearchResponse' });
export type ParkingSearchResponse = z.infer<typeof ParkingSearchResponseSchema>;

const WALL_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export const OpeningPeriodSchema = z
  .object({
    /** ISO weekday: Monday = 1 … Sunday = 7. */
    weekday: z.int().min(1).max(7),
    /** Local wall time `HH:MM` in the listing's time zone. */
    opens: z.string().regex(WALL_TIME),
    /** `24:00` means midnight at the end of the day. */
    closes: z.string().regex(WALL_TIME),
  })
  .register(contractsRegistry, { id: 'OpeningPeriod' });
export type OpeningPeriod = z.infer<typeof OpeningPeriodSchema>;

/**
 * Days, both ends included, that keep other hours than the week's, on the listing's wall clock.
 * With `hours`, open `[opens, closes)` each day instead of the week's hours. With `closedHours`,
 * the week's hours less `[from, to)`. With neither, closed all day. Never both.
 */
export const HoursExceptionSchema = z
  .object({
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    hours: z
      .object({ opens: z.string().regex(WALL_TIME), closes: z.string().regex(WALL_TIME) })
      .nullable(),
    closedHours: z
      .object({ from: z.string().regex(WALL_TIME), to: z.string().regex(WALL_TIME) })
      .nullable(),
  })
  .register(contractsRegistry, { id: 'HoursException' });
export type HoursException = z.infer<typeof HoursExceptionSchema>;

export const ParkingSpaceSchema = z
  .object({
    /** What a booking names: the driver picks the space (decision #9). */
    id: z.uuid(),
    label: z.string(),
    features: z.array(ParkingFeatureSchema),
    /** The largest vehicle the owner says it takes, in centimetres; null where they gave no limit. */
    maxHeightCm: z.int().nullable(),
    maxLengthCm: z.int().nullable(),
    maxWidthCm: z.int().nullable(),
    hourlyRate: MoneySchema,
    /** For this space and the requested window; null when the request named none. */
    total: MoneySchema.nullable(),
  })
  .register(contractsRegistry, { id: 'ParkingSpace' });
export type ParkingSpace = z.infer<typeof ParkingSpaceSchema>;

export const ParkingAvailabilitySchema = z
  .object({
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    /** Open for the whole window. */
    open: z.boolean(),
    /** Spaces no booking or hold takes during the window, nor the owner's gap after one. */
    freeSpaces: z.int().nonnegative(),
    /** For the cheapest free space; the cheapest space when none is free. */
    total: MoneySchema,
  })
  .register(contractsRegistry, { id: 'ParkingAvailability' });
export type ParkingAvailability = z.infer<typeof ParkingAvailabilitySchema>;

export const CANCELLATION_POLICIES = ['oneHour', 'oneDay', 'oneDayThenHalf'] as const;
export const CancellationPolicySchema = z.enum(CANCELLATION_POLICIES).register(contractsRegistry, {
  id: 'CancellationPolicy',
  description:
    'oneHour: full refund until 1 hour before the start. oneDay: until 24 hours before. ' +
    'oneDayThenHalf: full refund until 24 hours before, 50% until the start.',
});
export type CancellationPolicy = z.infer<typeof CancellationPolicySchema>;

/** Prices on top of the hourly rate, for drivers to read. Space prices scale all of them. */
export const ListingPriceRulesSchema = z
  .object({
    weekendRate: MoneySchema.nullable(),
    night: z.object({ rate: MoneySchema, from: z.string(), to: z.string() }).nullable(),
    /** Dated prices that have not ended yet. */
    dated: z.array(z.object({ startsOn: z.iso.date(), endsOn: z.iso.date(), rate: MoneySchema })),
    longStay: z.array(z.object({ minDays: z.int().positive(), percent: z.int().positive() })),
  })
  .register(contractsRegistry, { id: 'ListingPriceRules' });
export type ListingPriceRules = z.infer<typeof ListingPriceRulesSchema>;

/** Big garages have hundreds of spaces, and drivers don't pick one until booking. */
export const LISTING_SPACES_LIMIT = 48;

export const ParkingListingDetailSchema = ParkingListingSummarySchema.extend({
  description: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
  timeZone: z.string(),
  openingHours: z.array(OpeningPeriodSchema),
  /** Closures and special hours that have not ended, soonest first. The owner's notes stay out. */
  hoursExceptions: z.array(HoursExceptionSchema),
  /**
   * The first spaces in label order; `spaceCount` says how many there are in all. With a window,
   * only the spaces free for it, so a garage whose first spaces are booked still offers the rest.
   */
  spaces: z.array(ParkingSpaceSchema).max(LISTING_SPACES_LIMIT),
  photos: z.array(ListingPhotoSchema),
  priceRules: ListingPriceRulesSchema,
  cancellationPolicy: CancellationPolicySchema.nullable(),
  /** Present when the request named a window. */
  availability: ParkingAvailabilitySchema.nullable(),
  /**
   * Whether a driver can book here now. Until payments exist (Phase 4) only on a local run,
   * where a booking is confirmed without one (decision #33).
   */
  bookingOpen: z.boolean(),
}).register(contractsRegistry, { id: 'ParkingListingDetail' });
export type ParkingListingDetail = z.infer<typeof ParkingListingDetailSchema>;
