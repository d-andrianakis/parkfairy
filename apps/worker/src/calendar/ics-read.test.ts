import { describe, expect, it } from 'vitest';

import { NotACalendar, readCalendar } from './ics-read.js';

const NOW = new Date('2026-11-22T10:00:00Z');
const UNTIL = new Date('2027-12-31T00:00:00Z');
const read = (body: string, max = 500) =>
  readCalendar(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`, {
    zone: 'Europe/Athens',
    now: NOW,
    until: UNTIL,
    max,
  });
const event = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT', ''].join('\r\n');
const iso = (result: ReturnType<typeof read>) =>
  result.events.map((one) => [one.start.toISOString(), one.end.toISOString()]);

describe('readCalendar', () => {
  it('reads UTC times', () => {
    expect(iso(read(event('DTSTART:20261201T080000Z', 'DTEND:20261201T100000Z')))).toEqual([
      ['2026-12-01T08:00:00.000Z', '2026-12-01T10:00:00.000Z'],
    ]);
  });

  it('reads a named zone, a quoted one, and a floating time on the listing’s clock', () => {
    expect(
      iso(
        read(
          event(
            'DTSTART;TZID=Europe/London:20261201T080000',
            'DTEND;TZID="Europe/London":20261201T090000',
          ) +
            event('DTSTART:20261202T080000', 'DTEND:20261202T090000') +
            // A zone nobody knows (Outlook's Windows names): the listing's.
            event(
              'DTSTART;TZID=GTB Standard Time:20261203T080000',
              'DTEND;TZID=GTB Standard Time:20261203T090000',
            ),
        ),
      ),
    ).toEqual([
      ['2026-12-01T08:00:00.000Z', '2026-12-01T09:00:00.000Z'],
      ['2026-12-02T06:00:00.000Z', '2026-12-02T07:00:00.000Z'],
      ['2026-12-03T06:00:00.000Z', '2026-12-03T07:00:00.000Z'],
    ]);
  });

  it('reads whole days as the listing’s midnights, the end day exclusive, and one with no end as a day', () => {
    expect(
      iso(
        read(
          // Airbnb's own form: a reservation over two nights.
          event('DTSTART;VALUE=DATE:20261205', 'DTEND;VALUE=DATE:20261207', 'SUMMARY:Reserved') +
            event('DTSTART;VALUE=DATE:20261210'),
        ),
      ),
    ).toEqual([
      ['2026-12-04T22:00:00.000Z', '2026-12-06T22:00:00.000Z'],
      ['2026-12-09T22:00:00.000Z', '2026-12-10T22:00:00.000Z'],
    ]);
  });

  it('takes a day as the clock has it across a change: 23 hours in spring', () => {
    const [day] = read(event('DTSTART;VALUE=DATE:20270328')).events;
    expect((day!.end.getTime() - day!.start.getTime()) / 3_600_000).toBe(23);
  });

  it('takes a day as 25 hours in autumn, and a named-zone time in the spring gap as the clock does', () => {
    const [autumn] = read(event('DTSTART;VALUE=DATE:20271031')).events;
    expect((autumn!.end.getTime() - autumn!.start.getTime()) / 3_600_000).toBe(25);
    // 03:30 doesn't happen in Athens that night: it reads as 04:30, the time a clock would show.
    const [gap] = read(
      event(
        'DTSTART;TZID=Europe/Athens:20270328T033000',
        'DTEND;TZID=Europe/Athens:20270328T060000',
      ),
    ).events;
    expect(gap!.start.toISOString()).toBe('2027-03-28T01:30:00.000Z');
  });

  it('reads DURATION, and drops a moment or a negative one', () => {
    expect(
      iso(
        read(
          event('DTSTART:20261201T080000Z', 'DURATION:PT1H30M') +
            event('DTSTART:20261202T080000Z', 'DURATION:P1DT2H') +
            event('DTSTART:20261203T080000Z', 'DURATION:P1W') +
            event('DTSTART:20261204T080000Z', 'DURATION:-PT1H') +
            event('DTSTART:20261205T080000Z'),
        ),
      ),
    ).toEqual([
      ['2026-12-01T08:00:00.000Z', '2026-12-01T09:30:00.000Z'],
      ['2026-12-02T08:00:00.000Z', '2026-12-03T10:00:00.000Z'],
      ['2026-12-03T08:00:00.000Z', '2026-12-10T08:00:00.000Z'],
    ]);
  });

  it('skips cancelled and free events, events over, too far, ending before they start, or unreadable', () => {
    expect(
      read(
        event('DTSTART:20261201T080000Z', 'DTEND:20261201T090000Z', 'STATUS:CANCELLED') +
          event('DTSTART:20261201T080000Z', 'DTEND:20261201T090000Z', 'TRANSP:TRANSPARENT') +
          event('DTSTART:20261101T080000Z', 'DTEND:20261101T090000Z') +
          event('DTSTART:20290101T080000Z', 'DTEND:20290101T090000Z') +
          event('DTSTART:20261201T100000Z', 'DTEND:20261201T090000Z') +
          event('DTSTART:20260231T080000Z', 'DTEND:20260231T090000Z') +
          event('DTSTART:tomorrow', 'DTEND:20261201T090000Z') +
          event('DTEND:20261201T090000Z'),
      ).events,
    ).toEqual([]);
  });

  it('keeps an event under way, which started before now', () => {
    expect(iso(read(event('DTSTART:20261122T090000Z', 'DTEND:20261122T110000Z')))).toHaveLength(1);
  });

  it('unfolds lines, reads LF line ends, and ignores an alarm’s own properties', () => {
    const text = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART:20261201T0800',
      ' 00Z',
      'BEGIN:VALARM',
      'TRIGGER:-PT15M',
      'DTSTART:20200101T000000Z',
      'END:VALARM',
      'DTEND:20261201T090000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n');
    const { events } = readCalendar(text, {
      zone: 'Europe/Athens',
      now: NOW,
      until: UNTIL,
      max: 5,
    });
    expect(events.map((one) => one.start.toISOString())).toEqual(['2026-12-01T08:00:00.000Z']);
  });

  it('keeps the earliest up to the cap, and says there were more', () => {
    const body = [3, 1, 2]
      .map((day) => event(`DTSTART:2026120${day}T080000Z`, `DTEND:2026120${day}T090000Z`))
      .join('');
    const result = read(body, 2);
    expect(result.truncated).toBe(true);
    expect(result.events.map((one) => one.start.getUTCDate())).toEqual([1, 2]);
    expect(read(body, 3).truncated).toBe(false);
  });

  it('refuses what is not a calendar', () => {
    expect(() =>
      readCalendar('<html>Sign in</html>', {
        zone: 'Europe/Athens',
        now: NOW,
        until: UNTIL,
        max: 5,
      }),
    ).toThrow(NotACalendar);
  });

  it('reads nothing but the times: guests’ names never come out of it', () => {
    const [one] = read(
      event(
        'DTSTART:20261201T080000Z',
        'DTEND:20261201T090000Z',
        'SUMMARY:Jane Doe (HMABCDEF)',
        'DESCRIPTION:Phone +30 690 000 0000',
        'ATTENDEE:mailto:jane@example.com',
      ),
    ).events;
    expect(Object.keys(one!)).toEqual(['start', 'end']);
  });
});
