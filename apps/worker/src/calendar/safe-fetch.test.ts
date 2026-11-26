import type { LookupAddress } from 'node:dns';
import { EventEmitter } from 'node:events';
import type { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import {
  FETCH_MAX_BYTES,
  fetchCalendar,
  FetchRefused,
  guardedLookup,
  isPublicAddress,
} from './safe-fetch.js';

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '192.0.2.10',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '64:ff9b::7f00:1',
    '2001:0:4136:e378::1',
    '2001:db8::1',
    '2002:7f00:1::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    // IPv4-compatible and other forms outside global unicast (security review).
    '::7f00:1',
    '::ffff:0:7f00:1',
    '3fff::1',
    '5f00::1',
    '4000::1',
    'not-an-address',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    '93.184.216.34',
    '1.1.1.1',
    '172.32.0.1',
    '2606:4700:4700::1111',
    '2a00:1450:4001::200e',
  ])('takes %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

/** A resolver answering what the test says, as `dns.lookup` with `all: true` does. */
const resolver = (addresses: LookupAddress[] | Error) =>
  ((_host: string, _options: unknown, callback: (e: Error | null, a: LookupAddress[]) => void) => {
    if (addresses instanceof Error) callback(addresses, []);
    else callback(null, addresses);
  }) as unknown as Parameters<typeof guardedLookup>[0];

describe('guardedLookup', () => {
  const ask = (addresses: LookupAddress[] | Error, all: boolean) =>
    new Promise<{ error: NodeJS.ErrnoException | null; address: unknown; family?: number }>(
      (done) =>
        guardedLookup(resolver(addresses))('cal.example.com', { all }, (error, address, family) =>
          done({ error, address, family }),
        ),
    );

  it('answers one address, or all, as the socket asks, when every one is public', async () => {
    const both = [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1::1', family: 6 },
    ];
    expect(await ask(both, false)).toEqual({ error: null, address: '93.184.216.34', family: 4 });
    expect(await ask(both, true)).toMatchObject({ error: null, address: both });
  });

  it('refuses the name if any address is private: no picking the good one (rebinding)', async () => {
    const mixed = [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ];
    for (const all of [true, false]) {
      expect((await ask(mixed, all)).error?.code).toBe('EBLOCKED');
    }
    expect((await ask([], false)).error?.code).toBe('EBLOCKED');
  });

  it('passes a resolver error on', async () => {
    const failure = Object.assign(new Error('nope'), { code: 'ENOTFOUND' });
    expect((await ask(failure, false)).error?.code).toBe('ENOTFOUND');
  });

  it('is the lookup the real socket uses: a private answer fails before any connection', async () => {
    // No stand-in request: Node's own https, whose socket asks this lookup and gets the refusal.
    const lookup = guardedLookup(resolver([{ address: '127.0.0.1', family: 4 }]));
    await expect(fetchCalendar('https://cal.example.com/a.ics', { lookup })).rejects.toEqual(
      new FetchRefused('blockedAddress'),
    );
  });
});

interface Reply {
  status: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

/** A stand-in for `https.request` answering each call with the next reply; records what was asked. */
function fakeRequest(replies: (Reply | Error)[]) {
  const asked: { host?: string | null; path?: string | null; headers?: unknown }[] = [];
  const request = vi.fn(
    (options: Parameters<typeof httpsRequest>[0], callback: (res: unknown) => void) => {
      const settings = options as { host?: string; path?: string; headers?: unknown };
      asked.push({ host: settings.host, path: settings.path, headers: settings.headers });
      const req = new EventEmitter() as EventEmitter & { end: () => void };
      const reply = replies.shift();
      req.end = () => {
        queueMicrotask(() => {
          if (!reply) return req.emit('error', new Error('no reply'));
          if (reply instanceof Error) return req.emit('error', reply);
          const res = Readable.from(
            reply.body === undefined ? [] : [Buffer.from(reply.body)],
          ) as Readable & {
            statusCode: number;
            headers: Record<string, string>;
          };
          res.statusCode = reply.status;
          res.headers = reply.headers ?? {};
          callback(res);
        });
      };
      return req;
    },
  ) as unknown as typeof httpsRequest;
  return { request, asked };
}

const CALENDAR = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';

describe('fetchCalendar', () => {
  it('reads a 200, asking for no compression and sending the path and query', async () => {
    const { request, asked } = fakeRequest([{ status: 200, body: CALENDAR }]);
    expect(await fetchCalendar('https://cal.example.com/ical/a.ics?s=secret', { request })).toBe(
      CALENDAR,
    );
    expect(asked[0]).toMatchObject({
      host: 'cal.example.com',
      path: '/ical/a.ics?s=secret',
      headers: { 'accept-encoding': 'identity' },
    });
  });

  it('follows a redirect three times at most, each target checked as the first', async () => {
    const hop = (location: string): Reply => ({ status: 302, headers: { location } });
    const { request, asked } = fakeRequest([
      hop('/b.ics'),
      hop('https://cdn.example.net/c.ics'),
      { status: 200, body: CALENDAR },
    ]);
    expect(await fetchCalendar('https://cal.example.com/a.ics', { request })).toBe(CALENDAR);
    expect(asked.map((one) => `${one.host}${one.path}`)).toEqual([
      'cal.example.com/a.ics',
      'cal.example.com/b.ics',
      'cdn.example.net/c.ics',
    ]);
    const loop = fakeRequest([hop('/1'), hop('/2'), hop('/3'), hop('/4'), hop('/5')]);
    await expect(
      fetchCalendar('https://cal.example.com/0', { request: loop.request }),
    ).rejects.toEqual(new FetchRefused('httpError'));
    expect(loop.asked).toHaveLength(4);
  });

  it.each([
    ['http', 'http://cal.example.com/a.ics'],
    ['an address', 'https://169.254.169.254/latest/meta-data/'],
    ['localhost', 'https://localhost/a.ics'],
    ['another port', 'https://cal.example.com:22/'],
  ])('never follows a redirect to %s', async (_, location) => {
    const { request, asked } = fakeRequest([{ status: 301, headers: { location } }]);
    await expect(fetchCalendar('https://cal.example.com/a.ics', { request })).rejects.toEqual(
      new FetchRefused('httpError'),
    );
    expect(asked).toHaveLength(1);
  });

  it('refuses a saved address that fails the check, without asking', async () => {
    const { request, asked } = fakeRequest([]);
    await expect(fetchCalendar('https://127.0.0.1/a.ics', { request })).rejects.toEqual(
      new FetchRefused('blockedAddress'),
    );
    expect(asked).toEqual([]);
  });

  it('says why: another status, a compressed body, too large (said or sent), unreachable', async () => {
    const cases: [Reply | Error, string][] = [
      [{ status: 404 }, 'httpError'],
      [{ status: 302 }, 'httpError'],
      [{ status: 200, headers: { 'content-encoding': 'gzip' }, body: 'x' }, 'notCalendar'],
      [{ status: 200, headers: { 'content-length': String(FETCH_MAX_BYTES + 1) } }, 'tooLarge'],
      [{ status: 200, body: Buffer.alloc(FETCH_MAX_BYTES + 1, 0x41) }, 'tooLarge'],
      [Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }), 'unreachable'],
      [Object.assign(new Error('blocked'), { code: 'EBLOCKED' }), 'blockedAddress'],
    ];
    for (const [reply, problem] of cases) {
      const { request } = fakeRequest([reply]);
      await expect(fetchCalendar('https://cal.example.com/a.ics', { request })).rejects.toEqual(
        new FetchRefused(problem as FetchRefused['problem']),
      );
    }
  });

  it('calls a stopped fetch a timeout', async () => {
    const stop = new AbortController();
    stop.abort();
    const { request } = fakeRequest([Object.assign(new Error('aborted'), { code: 'ABORT_ERR' })]);
    await expect(
      fetchCalendar('https://cal.example.com/a.ics', { request, signal: stop.signal }),
    ).rejects.toEqual(new FetchRefused('timeout'));
  });
});
