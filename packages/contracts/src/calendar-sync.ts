import { z } from 'zod';

import { LocaleSchema } from './i18n.js';
import { contractsRegistry } from './registry.js';
import { addDays } from './time.js';
import { HOURS_EXCEPTION_AHEAD_DAYS, message, type ValidationMessage } from './validation.js';

/**
 * Calendar sync (5A.7, decided 2026-11-22): an owner can block one space for a while ("I'm using it
 * myself"), give each space a private calendar feed that another platform or their own calendar
 * reads, and bring in another platform's calendar for a space, whose events block it.
 *
 * - A **block** is timed, on the listing's half hours, and refused while a live booking (a running
 *   hold included) meets it, until the owner cancels that booking (as closures, #27). An imported
 *   block never cancels anything: it only keeps new bookings off the space, and the owners are told
 *   of a stay it meets.
 * - A **feed** is one per space and per person, reached by a secret in its address (stored hashed,
 *   shown once). It carries no driver's name, plate or reference, since calendars sync to services
 *   nobody chose, and it is re-checked against the person's role on the listing at every fetch.
 * - An **import** is fetched by the worker every 30 minutes, over https from public addresses only.
 *
 * Owners, co-owners and managers may all do this (#69 gave managers the closures and cancels).
 */

/** How much each space keeps: enough for a year of the owner's own use, and a cap on what we store. */
export const CALENDAR_SYNC_LIMITS = {
  /** Upcoming blocks an owner sets on one space. */
  blocksPerSpace: 100,
  /** The owner's own note on a block, never shown to drivers or put in a feed. */
  noteLength: 80,
  /** Other calendars brought in for one space. */
  importsPerSpace: 3,
  /**
   * Calendars one account brings in, over every listing: each is a fetch every 30 minutes from our
   * one worker queue, so one account's thousands would starve everyone's (security review, 5A.7).
   */
  importsPerAccount: 60,
  /** Events one imported calendar may hold; the rest of a bigger one are left out, and it says so. */
  eventsPerImport: 500,
  /** A calendar address, as browsers and calendar apps keep them. */
  urlLength: 2048,
} as const;

/** How often the worker fetches each imported calendar, and the least wait for a fetch on request. */
export const CALENDAR_IMPORT_EVERY_MINUTES = 30;
export const CALENDAR_IMPORT_RETRY_MINUTES = 5;

/** Where a block came from: the owner, or an imported calendar's event. */
export const SPACE_BLOCK_SOURCES = ['owner', 'import'] as const;
export type SpaceBlockSource = (typeof SPACE_BLOCK_SOURCES)[number];

/** Why the last fetch of an imported calendar failed; the page says each in words. */
export const CALENDAR_IMPORT_PROBLEMS = [
  /** The name doesn't resolve, the connection was refused or broke. */
  'unreachable',
  /** It resolves to a private, local or reserved address, which we never fetch. */
  'blockedAddress',
  /** It answered something other than 200, or tried to send us elsewhere. */
  'httpError',
  /** It took longer than the fetch allows. */
  'timeout',
  /** It answered more than a calendar of ours would hold. */
  'tooLarge',
  /** What came back is not an iCalendar file. */
  'notCalendar',
] as const;
export const CalendarImportProblemSchema = z
  .enum(CALENDAR_IMPORT_PROBLEMS)
  .register(contractsRegistry, { id: 'CalendarImportProblem' });
export type CalendarImportProblem = z.infer<typeof CalendarImportProblemSchema>;

/** The WHATWG URL every runtime here has (Node, browsers); this package's `lib` names no DOM. */
interface ParsedUrl {
  protocol: string;
  username: string;
  password: string;
  hostname: string;
  port: string;
}
const Url = (
  globalThis as unknown as {
    URL: { new (value: string): ParsedUrl; canParse(value: string): boolean };
  }
).URL;

const HALF_HOUR = /^(?:[01]\d|2[0-3]):(?:00|30)$/;
const CONTROL_CHARACTERS = /^[^\p{Cc}\p{Cs}]*$/u;
const isoDate = z.iso.date();
const isDate = (value: unknown) => isoDate.safeParse(value).success;

/**
 * A block, on the listing's wall clock: from `startDate startTime` to `endDate endTime`, both on the
 * half hour. The server turns them into instants in the listing's time zone, so a browser's own zone
 * never enters it. A block that has ended is refused; one past the furthest stay is too.
 */
export const SpaceBlockInputSchema = z
  .object({
    startDate: z.iso.date(message('dateRequired')),
    startTime: z.string().regex(HALF_HOUR, message('timeNotOnStep')),
    endDate: z.iso.date(message('dateRequired')),
    endTime: z.string().regex(HALF_HOUR, message('timeNotOnStep')),
    note: z
      .string()
      .trim()
      .regex(CONTROL_CHARACTERS, message('invalid'))
      .max(CALENDAR_SYNC_LIMITS.noteLength, message('textTooLong'))
      .nullable(),
  })
  .strict()
  .superRefine(({ startDate, startTime, endDate, endTime }, ctx) => {
    const issue = (path: string, key: ValidationMessage) =>
      ctx.addIssue({ code: 'custom', path: [path], message: message(key) });
    if (!isDate(startDate) || !isDate(endDate)) return;
    if (!HALF_HOUR.test(startTime) || !HALF_HOUR.test(endTime)) return;
    // The same clock on both sides, so the strings compare as the times do.
    if (`${endDate}T${endTime}` <= `${startDate}T${startTime}`)
      issue(endDate === startDate ? 'endTime' : 'endDate', 'untilBeforeFrom');
    // A day either side of the platform's today: the listing's own zone is the server's to apply.
    const today = new Date().toISOString().slice(0, 10);
    if (endDate < addDays(today, -1)) issue('endDate', 'dateInPast');
    else if (endDate > addDays(today, HOURS_EXCEPTION_AHEAD_DAYS)) issue('endDate', 'dateTooFar');
  })
  .register(contractsRegistry, { id: 'SpaceBlockInput' });
export type SpaceBlockInput = z.infer<typeof SpaceBlockInputSchema>;

export const SpaceBlockSchema = z
  .object({
    id: z.uuid(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    source: z.enum(SPACE_BLOCK_SOURCES),
    /** The owner's note; never one of an imported event (other platforms put guests' names there). */
    note: z.string().nullable(),
    /** The calendar it came from, for an imported block. */
    importId: z.uuid().nullable(),
  })
  .register(contractsRegistry, { id: 'SpaceBlock' });
export type SpaceBlock = z.infer<typeof SpaceBlockSchema>;

/**
 * Whether an address may be fetched as a calendar, read without the network: https on its usual
 * port, a name rather than an address (an IP literal is how most SSRF starts, and no calendar
 * service hands one out), no user and password in it. Where the name resolves to is the worker's
 * to check at every fetch, since DNS can change after this said yes. Null when it may.
 */
export function calendarUrlProblem(value: string): 'invalid' | null {
  if (value.length > CALENDAR_SYNC_LIMITS.urlLength || !Url.canParse(value)) return 'invalid';
  const url = new Url(value);
  if (url.protocol !== 'https:' || url.username || url.password) return 'invalid';
  if (url.port !== '' && url.port !== '443') return 'invalid';
  // `localhost.` and `db.internal.` name the same hosts as without the dot (security review).
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  // `[::1]`, `127.0.0.1`, and the forms URL parsing turns into one (`0x7f.1`, `2130706433`).
  if (host.startsWith('[') || /^[\d.]+$/.test(host)) return 'invalid';
  // One label, or a name only this machine or a local network has.
  if (!host.includes('.') || /(?:^|\.)(?:localhost|local|internal|home\.arpa|lan)$/.test(host)) {
    return 'invalid';
  }
  return null;
}

/** `webcal://` (and `webcals://`), which most platforms show, is https by another name. */
export const asHttpsCalendarUrl = (value: string) =>
  value.trim().replace(/^webcals?:\/\//i, 'https://');

/**
 * Another platform's calendar for this space, `webcal://` or `https://`; the server saves it as
 * https (`asHttpsCalendarUrl`).
 */
export const CalendarImportInputSchema = z
  .object({
    url: z
      .string(message('calendarUrlInvalid'))
      .trim()
      .refine(
        (value) => calendarUrlProblem(asHttpsCalendarUrl(value)) === null,
        message('calendarUrlInvalid'),
      ),
  })
  .strict()
  .register(contractsRegistry, { id: 'CalendarImportInput' });
export type CalendarImportInput = z.infer<typeof CalendarImportInputSchema>;

/**
 * An imported calendar as the owner sees it: only its host, never the whole address, which is a
 * secret of the other platform's (whoever has it reads that calendar).
 */
export const CalendarImportSchema = z
  .object({
    id: z.uuid(),
    host: z.string(),
    createdAt: z.iso.datetime(),
    /** The last fetch that worked, and how many events it brought in. */
    syncedAt: z.iso.datetime().nullable(),
    events: z.int().min(0).nullable(),
    /** More events than an import keeps: the earliest are kept. */
    truncated: z.boolean(),
    /** The last fetch failed, and why; null when it worked or none has run yet. */
    problem: CalendarImportProblemSchema.nullable(),
    /** When it is next fetched. */
    nextSyncAt: z.iso.datetime(),
  })
  .register(contractsRegistry, { id: 'CalendarImport' });
export type CalendarImport = z.infer<typeof CalendarImportSchema>;

/** A space's feed, without its address: that was shown once, when it was made. */
export const SpaceCalendarFeedSchema = z
  .object({
    createdAt: z.iso.datetime(),
    lastFetchedAt: z.iso.datetime().nullable(),
  })
  .register(contractsRegistry, { id: 'SpaceCalendarFeed' });
export type SpaceCalendarFeed = z.infer<typeof SpaceCalendarFeedSchema>;

/** A new feed's address, shown this once. Making another replaces it, and the old one stops. */
export const SpaceCalendarFeedCreatedSchema = z
  .object({ url: z.url() })
  .register(contractsRegistry, { id: 'SpaceCalendarFeedCreated' });
export type SpaceCalendarFeedCreated = z.infer<typeof SpaceCalendarFeedCreatedSchema>;

/** The feed's language: the event titles a calendar shows are written in it. */
export const SpaceCalendarFeedInputSchema = z
  .object({ locale: LocaleSchema })
  .strict()
  .register(contractsRegistry, { id: 'SpaceCalendarFeedInput' });
export type SpaceCalendarFeedInput = z.infer<typeof SpaceCalendarFeedInputSchema>;

/** Blocks shown for a space: the upcoming ones, its own first, imported ones up to this. */
export const SPACE_BLOCKS_SHOWN = 200;

/** The calendar-sync page: one space at a time, since a garage has hundreds. */
export const OwnerSpaceCalendarSchema = z
  .object({
    id: z.uuid(),
    name: z.string().nullable(),
    contentLocale: LocaleSchema,
    timeZone: z.string(),
    spaces: z.array(z.object({ id: z.uuid(), label: z.string() })),
    /** The space shown: the one asked for, else the first; null for a listing with none yet. */
    space: z
      .object({
        id: z.uuid(),
        label: z.string(),
        /** Upcoming and under way, in order of start. */
        blocks: z.array(SpaceBlockSchema).max(SPACE_BLOCKS_SHOWN),
        /** More imported blocks than are shown. */
        truncated: z.boolean(),
        feed: SpaceCalendarFeedSchema.nullable(),
        imports: z.array(CalendarImportSchema).max(CALENDAR_SYNC_LIMITS.importsPerSpace),
      })
      .nullable(),
  })
  .register(contractsRegistry, { id: 'OwnerSpaceCalendar' });
export type OwnerSpaceCalendar = z.infer<typeof OwnerSpaceCalendarSchema>;

export const OwnerSpaceCalendarQuerySchema = z
  .object({ space: z.uuid(message('invalid')).optional() })
  .register(contractsRegistry, { id: 'OwnerSpaceCalendarQuery' });

/** The `code`s the calendar-sync routes answer with besides `LISTING_NOT_FOUND`. */
export const CALENDAR_SYNC_ERROR_CODES = [
  /** Not a space of this listing, or one taken out of use. */
  'SPACE_NOT_FOUND',
  'BLOCK_NOT_FOUND',
  'IMPORT_NOT_FOUND',
  /** A booking or a running hold meets the block: cancel it first (#27). `bookings` counts them. */
  'SPACE_BOOKED',
  /** Another of the owner's blocks on the space meets this one. */
  'BLOCK_OVERLAP',
  /** It has ended already, in the listing's time zone. */
  'BLOCK_IN_PAST',
  'BLOCK_LIMIT',
  'IMPORT_LIMIT',
  /** The account has brought in as many calendars as one account may. */
  'IMPORT_ACCOUNT_LIMIT',
  /** That calendar is brought in for this space already. */
  'IMPORT_EXISTS',
  /** Fetched a moment ago: the next fetch is soon enough. */
  'SYNC_TOO_SOON',
] as const;
export type CalendarSyncErrorCode = (typeof CALENDAR_SYNC_ERROR_CODES)[number];
