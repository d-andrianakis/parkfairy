import { randomBytes } from 'node:crypto';

import type * as DatabaseModule from '@parkfairy/database';
import {
  calendarUrlContext,
  claimDueImports,
  createFieldCrypto,
  type Database,
  deferImport,
  markImportFailed,
  saveImportedEvents,
} from '@parkfairy/database';
import type { Job } from 'bullmq';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FetchRefused } from '../calendar/safe-fetch.js';
import { QUEUES } from '../queues.js';
import {
  calendarImportsProcessor,
  FETCHES_AT_ONCE,
  IMPORTS_PER_RUN,
  RUN_MS,
  syncCalendarImports,
} from './calendar-imports.js';

vi.mock('@parkfairy/database', async (importOriginal) => ({
  // The real encryption and its contexts; the database calls are stand-ins.
  ...(await importOriginal<typeof DatabaseModule>()),
  claimDueImports: vi.fn(),
  deferImport: vi.fn(),
  markImportFailed: vi.fn(),
  saveImportedEvents: vi.fn(),
}));

const db = {} as Database;
const logger = pino({ level: 'silent' });
const NOW = new Date('2026-11-22T10:00:00Z');
const CALENDAR = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'DTSTART:20261201T080000Z',
  'DTEND:20261201T090000Z',
  'SUMMARY:Jane Doe',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');
const calendarCrypto = createFieldCrypto(randomBytes(32));
/** A claimed import, its address encrypted bound to it, as the database hands it over. */
const due = (
  id: string,
  url = `https://cal.example.com/${id}.ics`,
  timeZone = 'Europe/Athens',
) => ({
  id,
  urlEncrypted: calendarCrypto.encrypt(url, calendarUrlContext(id)),
  timeZone,
});

afterEach(() => vi.clearAllMocks());

describe('calendar imports processor', () => {
  it('runs one sweep a minute, one at a time over every worker', () => {
    expect(calendarImportsProcessor.queue).toBe(QUEUES.calendar);
    expect(calendarImportsProcessor.globalConcurrency).toBe(1);
    expect(calendarImportsProcessor.schedules).toEqual([
      { id: 'sync-calendar-imports', everyMs: 60_000 },
    ]);
  });

  it('fails loudly on a job it does not know', async () => {
    await expect(
      calendarImportsProcessor.process(
        { id: '1', name: 'nope' } as Job,
        { db, logger, calendarCrypto } as never,
      ),
    ).rejects.toThrow('Unknown calendar job: nope');
  });

  it('claims a batch, and saves the times each calendar holds, nothing else of them', async () => {
    vi.mocked(claimDueImports).mockResolvedValue([due('a'), due('b')]);
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 0, changed: true });
    const fetch = vi.fn().mockResolvedValue(CALENDAR);
    expect(await syncCalendarImports({ db, logger, calendarCrypto }, fetch, () => NOW)).toEqual({
      synced: 2,
      failed: 0,
    });
    expect(claimDueImports).toHaveBeenCalledWith(db, IMPORTS_PER_RUN);
    expect(fetch.mock.calls.map(([url]) => url as string)).toEqual([
      'https://cal.example.com/a.ics',
      'https://cal.example.com/b.ics',
    ]);
    expect(saveImportedEvents).toHaveBeenCalledWith(
      db,
      'a',
      [{ start: new Date('2026-12-01T08:00:00Z'), end: new Date('2026-12-01T09:00:00Z') }],
      false,
    );
    expect(markImportFailed).not.toHaveBeenCalled();
  });

  it('records why a fetch failed, or that it was no calendar, and goes on with the rest', async () => {
    vi.mocked(claimDueImports).mockResolvedValue([due('a'), due('b'), due('c')]);
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 0, changed: true });
    const fetch = vi.fn((url: string) => {
      if (url.endsWith('a.ics')) return Promise.reject(new FetchRefused('timeout'));
      return Promise.resolve(url.endsWith('b.ics') ? '<html>Sign in</html>' : CALENDAR);
    });
    expect(await syncCalendarImports({ db, logger, calendarCrypto }, fetch, () => NOW)).toEqual({
      synced: 1,
      failed: 2,
    });
    expect(
      vi
        .mocked(markImportFailed)
        .mock.calls.map(([, id, problem]) => [id, problem])
        .sort(),
    ).toEqual([
      ['a', 'timeout'],
      ['b', 'notCalendar'],
    ]);
  });

  it('throws on an error of ours, leaving the claim to lapse', async () => {
    vi.mocked(claimDueImports).mockResolvedValue([due('a')]);
    vi.mocked(saveImportedEvents).mockRejectedValue(new Error('database down'));
    await expect(
      syncCalendarImports(
        { db, logger, calendarCrypto },
        vi.fn().mockResolvedValue(CALENDAR),
        () => NOW,
      ),
    ).rejects.toThrow('database down');
    expect(markImportFailed).not.toHaveBeenCalled();
  });

  it(`fetches ${FETCHES_AT_ONCE} at a time`, async () => {
    vi.mocked(claimDueImports).mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => due(String(i))),
    );
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 0, changed: true });
    let running = 0;
    let most = 0;
    const fetch = vi.fn(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return CALENDAR;
    });
    await syncCalendarImports({ db, logger, calendarCrypto }, fetch, () => NOW);
    expect(most).toBe(FETCHES_AT_ONCE);
    expect(fetch).toHaveBeenCalledTimes(10);
  });

  it('stops at a shutdown and records nothing for what it stopped', async () => {
    const stop = new AbortController();
    vi.mocked(claimDueImports).mockResolvedValue([due('a'), due('b')]);
    const fetch = vi.fn(() => {
      stop.abort();
      return Promise.reject(new FetchRefused('timeout'));
    });
    await syncCalendarImports(
      { db, logger, signal: stop.signal, calendarCrypto },
      fetch,
      () => NOW,
    );
    expect(markImportFailed).not.toHaveBeenCalled();
    expect(saveImportedEvents).not.toHaveBeenCalled();
  });

  it('claims again while claims come back full and time is left, and stops when one is not', async () => {
    const full = Array.from({ length: IMPORTS_PER_RUN }, (_, i) => due(`a${i}`));
    vi.mocked(claimDueImports)
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce(Array.from({ length: IMPORTS_PER_RUN }, (_, i) => due(`b${i}`)))
      .mockResolvedValueOnce([due('c')]);
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 0, changed: false });
    const result = await syncCalendarImports(
      { db, logger, calendarCrypto },
      vi.fn().mockResolvedValue(CALENDAR),
      () => NOW,
      () => 0,
    );
    expect(claimDueImports).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ synced: 2 * IMPORTS_PER_RUN + 1, failed: 0 });
  });

  it(`stops claiming after ${RUN_MS / 1000} s, leaving the rest to the next run`, async () => {
    const full = Array.from({ length: IMPORTS_PER_RUN }, (_, i) => due(String(i)));
    vi.mocked(claimDueImports).mockResolvedValue(full);
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 0, changed: false });
    let now = 0;
    // Each look at the clock a whole run later: the first claim uses all the time there is.
    const clock = () => (now += RUN_MS);
    await syncCalendarImports(
      { db, logger, calendarCrypto },
      vi.fn().mockResolvedValue(CALENDAR),
      () => NOW,
      clock,
    );
    expect(claimDueImports).toHaveBeenCalledTimes(1);
  });

  it('passes the shutdown signal to each fetch', async () => {
    const stop = new AbortController();
    vi.mocked(claimDueImports).mockResolvedValue([due('a')]);
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 0, changed: true });
    const fetch = vi.fn().mockResolvedValue(CALENDAR);
    await syncCalendarImports(
      { db, logger, signal: stop.signal, calendarCrypto },
      fetch,
      () => NOW,
    );
    expect(fetch).toHaveBeenCalledWith('https://cal.example.com/a.ics', { signal: stop.signal });
  });

  it('reads a floating time on the listing’s own clock, and says when a calendar had more', async () => {
    vi.mocked(claimDueImports).mockResolvedValue([
      due('a', 'https://cal.example.com/a.ics', 'Europe/London'),
    ]);
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 0, changed: true });
    const floating = CALENDAR.replace(
      'DTSTART:20261201T080000Z',
      'DTSTART:20261201T080000',
    ).replace('DTEND:20261201T090000Z', 'DTEND:20261201T090000');
    await syncCalendarImports(
      { db, logger, calendarCrypto },
      vi.fn().mockResolvedValue(floating),
      () => NOW,
    );
    expect(saveImportedEvents).toHaveBeenCalledWith(
      db,
      'a',
      [{ start: new Date('2026-12-01T08:00:00Z'), end: new Date('2026-12-01T09:00:00Z') }],
      false,
    );
  });

  it('never writes the address to a log, whatever happens', async () => {
    const lines: string[] = [];
    const capture = pino({ level: 'trace' }, { write: (line: string) => lines.push(line) });
    vi.mocked(claimDueImports).mockResolvedValue([
      due('a', 'https://cal.example.com/ical/secret-one.ics'),
      due('b', 'https://cal.example.com/ical/secret-two.ics'),
    ]);
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 2, changed: true });
    const fetch = vi.fn((url: string) =>
      url.includes('two')
        ? Promise.reject(new FetchRefused('httpError'))
        : Promise.resolve(CALENDAR),
    );
    await syncCalendarImports({ db, logger: capture, calendarCrypto }, fetch, () => NOW);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join(' ')).not.toMatch(/secret|cal\.example\.com/);
  });

  it('lets every fetcher finish before failing the run', async () => {
    vi.mocked(claimDueImports).mockResolvedValue([due('a'), due('b')]);
    let finished = 0;
    vi.mocked(saveImportedEvents).mockImplementation(async (_db, id) => {
      if (id === 'a') throw new Error('database down');
      await new Promise((resolve) => setTimeout(resolve, 20));
      finished++;
      return { conflicts: 0, changed: true };
    });
    await expect(
      syncCalendarImports(
        { db, logger, calendarCrypto },
        vi.fn().mockResolvedValue(CALENDAR),
        () => NOW,
      ),
    ).rejects.toThrow('database down');
    expect(finished).toBe(1);
  });

  it('puts off an address that won’t decrypt, says so loudly, tells the owner nothing, and goes on', async () => {
    const lines: string[] = [];
    const capture = pino({ level: 'info' }, { write: (line: string) => lines.push(line) });
    // Encrypted for another row: a cell copied, or a key changed.
    vi.mocked(claimDueImports).mockResolvedValue([{ ...due('a'), id: 'b' }, due('c')]);
    vi.mocked(saveImportedEvents).mockResolvedValue({ conflicts: 0, changed: true });
    const fetch = vi.fn().mockResolvedValue(CALENDAR);
    expect(
      await syncCalendarImports({ db, logger: capture, calendarCrypto }, fetch, () => NOW),
    ).toEqual({ synced: 1, failed: 0 });
    expect(deferImport).toHaveBeenCalledWith(db, 'b');
    expect(markImportFailed).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(lines.join(' ')).toMatch(/"level":50.*does not decrypt/);
  });
});
