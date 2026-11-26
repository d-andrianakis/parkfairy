import { addDays, zonedTimeToUtc } from '@parkfairy/contracts';

/**
 * Reads another platform's calendar (5A.7) for what blocks a space: when each event starts and ends,
 * nothing else. Summaries, descriptions, attendees and locations are never read (other platforms
 * put guests' names and phone numbers there), so none of it can be kept or shown.
 *
 * What it understands, as Airbnb, Booking.com, Vrbo, Google and Outlook write them:
 * - UTC times (`…Z`), times in a named zone (`TZID=Europe/Athens`), floating times and whole days
 *   (`VALUE=DATE`), both read on the listing's clock when no zone is given or the zone is unknown;
 * - `DTEND`, or `DURATION`, or neither (a whole day lasts the day; a timed event with neither is
 *   a moment, which blocks nothing);
 * - `STATUS:CANCELLED` and `TRANSP:TRANSPARENT` ("free") events are skipped.
 *
 * A repeating event (`RRULE`) counts once, for its first time: expanding rules is a library's job,
 * and the platforms that sync spaces don't write them. The page says so.
 */

export interface ReadEvent {
  start: Date;
  end: Date;
}

export interface ReadCalendar {
  events: ReadEvent[];
  /** Events that fell in the window but past the cap: the earliest were kept. */
  truncated: boolean;
}

export class NotACalendar extends Error {}

const DAY_MS = 24 * 60 * 60_000;

/** Lines as the RFC folds them: a CRLF (or a bare LF) and a space or tab continue the line. */
function unfold(text: string): string[] {
  return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

interface Property {
  name: string;
  params: Record<string, string>;
  value: string;
}

/** `DTSTART;TZID="Europe/Athens";VALUE=DATE-TIME:20261122T100000`. Quoted parameters may hold `:`. */
function property(line: string): Property | null {
  let i = 0;
  let quoted = false;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ':' && !quoted) break;
  }
  if (i >= line.length) return null;
  const [name = '', ...rawParams] = line.slice(0, i).split(';');
  const params: Record<string, string> = {};
  for (const raw of rawParams) {
    const at = raw.indexOf('=');
    if (at > 0) params[raw.slice(0, at).toUpperCase()] = raw.slice(at + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1).trim() };
}

function knownZone(zone: string | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const DATE_VALUE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME_VALUE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;

/** A start or end as an instant, or null when it isn't one we can read. `allDay` for a date. */
function instant(prop: Property, zone: string): { at: Date; allDay: boolean } | null {
  const date = DATE_VALUE.exec(prop.value);
  if (date) {
    const day = `${date[1]}-${date[2]}-${date[3]}`;
    const at = zonedTimeToUtc(day, '00:00', zone);
    return at ? { at, allDay: true } : null;
  }
  const time = DATE_TIME_VALUE.exec(prop.value);
  if (!time) return null;
  const [, y, mo, d, h, mi, s, utc] = time;
  if (utc) {
    const at = new Date(Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!));
    // `20260231T…Z` rolls over to March: refused as the writer refuses it.
    return at.getUTCDate() === +d! && at.getUTCMonth() === +mo! - 1 ? { at, allDay: false } : null;
  }
  const own = prop.params.TZID;
  // To the minute: the listing's half hours are what bookings are made of.
  const at = zonedTimeToUtc(`${y}-${mo}-${d}`, `${h}:${mi}`, knownZone(own) ? own : zone);
  return at ? { at, allDay: false } : null;
}

const DURATION = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/** `P1DT2H30M` in milliseconds; null for a negative or unreadable one. */
function duration(value: string): number | null {
  const match = DURATION.exec(value);
  if (!match || match[1] === '-' || value === 'P' || value.endsWith('T')) return null;
  const [, , w = '0', d = '0', h = '0', m = '0', s = '0'] = match;
  return ((+w * 7 + +d) * 24 * 60 * 60 + +h * 3600 + +m * 60 + +s) * 1000;
}

/** The day after an all-day start, on the listing's clock (a clock change makes it 23 or 25 hours). */
function nextDay(start: Date, zone: string): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(start);
  return zonedTimeToUtc(addDays(day, 1), '00:00', zone) ?? new Date(start.getTime() + DAY_MS);
}

/**
 * The events that block the space between `now` and `until`, earliest first, at most `max`. Throws
 * `NotACalendar` when the text isn't one.
 */
export function readCalendar(
  text: string,
  { zone, now, until, max }: { zone: string; now: Date; until: Date; max: number },
): ReadCalendar {
  const lines = unfold(text);
  if (!lines.some((line) => line.trim().toUpperCase() === 'BEGIN:VCALENDAR')) {
    throw new NotACalendar();
  }
  const events: ReadEvent[] = [];
  let current: Property[] | null = null;
  // Nested blocks inside an event (VALARM) carry their own properties, which aren't the event's.
  let depth = 0;
  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      current = [];
      depth = 0;
      continue;
    }
    if (current === null) continue;
    if (upper.startsWith('BEGIN:')) {
      depth++;
      continue;
    }
    if (upper === 'END:VEVENT') {
      const event = eventOf(current, zone);
      if (event && event.end > now && event.start < until) events.push(event);
      current = null;
      continue;
    }
    if (upper.startsWith('END:')) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth > 0) continue;
    const prop = property(line);
    if (prop) current.push(prop);
  }
  events.sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime());
  return { events: events.slice(0, max), truncated: events.length > max };
}

function eventOf(props: Property[], zone: string): ReadEvent | null {
  const get = (name: string) => props.find((prop) => prop.name === name);
  if (get('STATUS')?.value.toUpperCase() === 'CANCELLED') return null;
  if (get('TRANSP')?.value.toUpperCase() === 'TRANSPARENT') return null;
  const startProp = get('DTSTART');
  const start = startProp ? instant(startProp, zone) : null;
  if (!start) return null;
  const endProp = get('DTEND');
  const lasting = get('DURATION');
  let end: Date | null = null;
  if (endProp) end = instant(endProp, zone)?.at ?? null;
  else if (lasting) {
    const ms = duration(lasting.value.toUpperCase());
    end = ms === null ? null : new Date(start.at.getTime() + ms);
  } else if (start.allDay) end = nextDay(start.at, zone);
  if (!end || end <= start.at) return null;
  return { start: start.at, end };
}
