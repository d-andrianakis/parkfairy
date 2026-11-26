import { describe, expect, it } from 'vitest';

import {
  asHttpsCalendarUrl,
  CALENDAR_SYNC_ERROR_CODES,
  CALENDAR_SYNC_LIMITS,
  CalendarImportInputSchema,
  calendarUrlProblem,
  SpaceBlockInputSchema,
  SpaceCalendarFeedInputSchema,
} from './calendar-sync.js';
import { addDays } from './time.js';
import { HOURS_EXCEPTION_AHEAD_DAYS } from './validation.js';

const today = new Date().toISOString().slice(0, 10);
const block = (overrides: Record<string, unknown> = {}) => ({
  startDate: addDays(today, 2),
  startTime: '09:00',
  endDate: addDays(today, 2),
  endTime: '18:30',
  note: null,
  ...overrides,
});
const issues = (value: unknown) => {
  const parsed = SpaceBlockInputSchema.safeParse(value);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => `${issue.path.join('.')}:${issue.message}`);
};

describe('SpaceBlockInputSchema', () => {
  it('takes a block on the half hour, overnight too, with a trimmed note', () => {
    expect(issues(block())).toEqual([]);
    expect(
      issues(block({ startTime: '22:00', endDate: addDays(today, 3), endTime: '02:00' })),
    ).toEqual([]);
    expect(SpaceBlockInputSchema.parse(block({ note: '  Δική μου χρήση ' })).note).toBe(
      'Δική μου χρήση',
    );
  });

  it('refuses times off the half hour and days that do not exist', () => {
    expect(issues(block({ startTime: '09:15' }))).toEqual(['startTime:timeNotOnStep']);
    expect(issues(block({ endTime: '24:00' }))).toEqual(['endTime:timeNotOnStep']);
    expect(issues(block({ startDate: '2026-02-31' }))).toEqual(['startDate:dateRequired']);
  });

  it('refuses an end at or before the start', () => {
    // The same day: the times are wrong, so the time field says so.
    expect(issues(block({ endTime: '09:00' }))).toEqual(['endTime:untilBeforeFrom']);
    expect(issues(block({ endDate: addDays(today, 1) }))).toContain('endDate:untilBeforeFrom');
  });

  it('refuses a block long over, and one past the furthest stay', () => {
    expect(issues(block({ startDate: addDays(today, -10), endDate: addDays(today, -5) }))).toEqual([
      'endDate:dateInPast',
    ]);
    expect(issues(block({ endDate: addDays(today, HOURS_EXCEPTION_AHEAD_DAYS + 2) }))).toEqual([
      'endDate:dateTooFar',
    ]);
  });

  it('keeps the note to its length and free of control characters, and takes nothing else', () => {
    expect(issues(block({ note: 'x'.repeat(CALENDAR_SYNC_LIMITS.noteLength + 1) }))).toEqual([
      'note:textTooLong',
    ]);
    expect(issues(block({ note: 'a\u0000b' }))).toEqual(['note:invalid']);
    expect(issues(block({ spaceId: 'x' }))).toHaveLength(1);
  });
});

describe('calendarUrlProblem', () => {
  it.each([
    'https://www.airbnb.com/calendar/ical/123.ics?s=abc',
    'https://admin.booking.com/hotel/hoteladmin/ical.html?t=abc',
    'https://calendar.google.com/calendar/ical/x%40group.calendar.google.com/private-abc/basic.ics',
    'https://cal.example.com:443/a.ics',
  ])('takes %s', (url) => {
    expect(calendarUrlProblem(url)).toBeNull();
  });

  it.each([
    ['plain http', 'http://cal.example.com/a.ics'],
    ['another scheme', 'ftp://cal.example.com/a.ics'],
    ['a file', 'file:///etc/passwd'],
    ['an IPv4 literal', 'https://169.254.169.254/latest/meta-data'],
    ['an IPv6 literal', 'https://[::ffff:127.0.0.1]/a.ics'],
    ['a number as a host', 'https://2130706433/a.ics'],
    ['a hex address', 'https://0x7f.1/a.ics'],
    ['localhost', 'https://localhost/a.ics'],
    ['a name under localhost', 'https://api.localhost/a.ics'],
    ['a local name', 'https://printer.local/a.ics'],
    ['an internal name', 'https://db.internal/a.ics'],
    ['one label', 'https://intranet/a.ics'],
    ['localhost with a trailing dot', 'https://localhost./a.ics'],
    ['an internal name with a trailing dot', 'https://metadata.google.internal./'],
    ['one label with a trailing dot', 'https://redis./'],
    ['a user and password', 'https://me:pw@cal.example.com/a.ics'],
    ['another port', 'https://cal.example.com:8443/a.ics'],
    ['too long', `https://cal.example.com/${'a'.repeat(CALENDAR_SYNC_LIMITS.urlLength)}`],
    ['not a URL', 'cal.example.com/a.ics'],
  ])('refuses %s', (_, url) => {
    expect(calendarUrlProblem(url)).toBe('invalid');
  });
});

describe('CalendarImportInputSchema', () => {
  it('takes webcal:// as https://, and says the one message otherwise', () => {
    expect(
      CalendarImportInputSchema.safeParse({ url: ' webcal://cal.example.com/a.ics ' }).success,
    ).toBe(true);
    expect(asHttpsCalendarUrl(' WEBCAL://cal.example.com/a.ics')).toBe(
      'https://cal.example.com/a.ics',
    );
    expect(asHttpsCalendarUrl('webcals://cal.example.com/a.ics')).toBe(
      'https://cal.example.com/a.ics',
    );
    const parsed = CalendarImportInputSchema.safeParse({ url: 'webcal://localhost/a.ics' });
    expect(parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)).toEqual([
      'calendarUrlInvalid',
    ]);
    expect(CalendarImportInputSchema.safeParse({ url: 1 }).success).toBe(false);
  });
});

describe('SpaceCalendarFeedInputSchema', () => {
  it('takes a language of ours only', () => {
    expect(SpaceCalendarFeedInputSchema.safeParse({ locale: 'el' }).success).toBe(true);
    expect(SpaceCalendarFeedInputSchema.safeParse({ locale: 'de' }).success).toBe(false);
  });
});

it('names each refusal once', () => {
  expect(new Set(CALENDAR_SYNC_ERROR_CODES).size).toBe(CALENDAR_SYNC_ERROR_CODES.length);
});
