import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { BlockList, isIPv4, isIPv6 } from 'node:net';

import { type CalendarImportProblem, calendarUrlProblem } from '@parkfairy/contracts';

/**
 * Fetches an owner's calendar address (5A.7) without letting it reach anything but the public
 * internet (SSRF). The address was checked when saved (`calendarUrlProblem`: https, a name, port 443,
 * no credentials); here, at every fetch:
 *
 * - **Every address the name resolves to is checked, and the connection goes to the one checked**:
 *   the check is the socket's own `lookup`, so a name that answers a public address to a first
 *   lookup and a private one to the next (DNS rebinding) can't slip between them. If any of a name's
 *   addresses is private, none is used.
 * - Private, loopback, link-local (cloud metadata at 169.254.169.254), carrier-grade NAT, multicast,
 *   documentation and reserved ranges are refused, and IPv6 forms that carry an IPv4 address
 *   (mapped, NAT64, 6to4, Teredo) are refused outright.
 * - Redirects are followed three times at most, each target checked as the first was.
 * - The answer is read up to a size and a time limit, uncompressed (no zip bombs), and nothing of it
 *   is logged.
 */

export class FetchRefused extends Error {
  constructor(readonly problem: CalendarImportProblem) {
    super(problem);
  }
}

/** What a calendar of ours would hold, and some: 500 events are about 150 KiB. */
export const FETCH_MAX_BYTES = 1024 * 1024;
export const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;

/**
 * One list per family: a single \`BlockList\` matches every IPv4 address against an IPv6 rule for the
 * IPv4-mapped range, which refused the whole public internet (found by this file's tests).
 */
const blockedV4 = new BlockList();
const blockedV6 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local: cloud metadata services
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and broadcast
] as const) {
  blockedV4.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96], // IPv4-mapped
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48],
  ['100::', 64], // discard
  ['2001::', 23], // IETF protocols, Teredo among them
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local, deprecated
  ['ff00::', 8], // multicast
  ['3fff::', 20], // documentation (RFC 9637)
  ['5f00::', 16], // segment routing
] as const) {
  blockedV6.addSubnet(network, prefix, 'ipv6');
}
/**
 * And IPv6 must be global unicast to begin with: whatever the list above misses (IPv4-compatible
 * `::7f00:1`, IPv4-translated forms, ranges assigned later) is outside it (security review).
 */
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/** Whether a resolved address is one we may connect to. */
export function isPublicAddress(address: string): boolean {
  if (isIPv4(address)) return !blockedV4.check(address, 'ipv4');
  if (isIPv6(address)) return globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
  return false;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * The socket's lookup: resolves every address, refuses the name if any is not public, and answers
 * in the form the socket asked for (one address, or all of them for Happy Eyeballs).
 */
export function guardedLookup(
  resolve: typeof dnsLookup = dnsLookup,
): (
  hostname: string,
  options: { all?: boolean; family?: number },
  callback: LookupCallback,
) => void {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, []);
      const list = addresses;
      if (list.length === 0 || !list.every(({ address }) => isPublicAddress(address))) {
        const refusal = Object.assign(new Error('Refused address'), { code: 'EBLOCKED' });
        return callback(refusal, []);
      }
      if (options.all) return callback(null, list);
      const [first] = list;
      return callback(null, first?.address ?? '', first?.family);
    });
  };
}

export interface FetchOptions {
  signal?: AbortSignal | undefined;
  lookup?: ReturnType<typeof guardedLookup>;
  /** For tests: a stand-in for `https.request`. */
  request?: typeof httpsRequest;
}

/** The calendar's text, or `FetchRefused` with the reason the owner is shown. */
export async function fetchCalendar(url: string, options: FetchOptions = {}): Promise<string> {
  const deadline = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  let target = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    // The saved address passed this when it was saved; a redirect elsewhere must pass it too.
    if (calendarUrlProblem(target) !== null) {
      throw new FetchRefused(hop === 0 ? 'blockedAddress' : 'httpError');
    }
    const answer = await once(target, signal, options);
    if (answer.kind === 'body') return answer.text;
    target = answer.location;
  }
  throw new FetchRefused('httpError');
}

type Answer = { kind: 'body'; text: string } | { kind: 'redirect'; location: string };

function once(url: string, signal: AbortSignal, options: FetchOptions): Promise<Answer> {
  const parsed = new URL(url);
  const request = options.request ?? httpsRequest;
  const settings: RequestOptions = {
    host: parsed.hostname,
    port: 443,
    path: `${parsed.pathname}${parsed.search}`,
    method: 'GET',
    lookup: (options.lookup ?? guardedLookup()) as RequestOptions['lookup'],
    signal,
    // Each fetch its own connection: no pooled socket outlives the check that opened it.
    agent: false,
    headers: {
      accept: 'text/calendar, text/plain;q=0.5',
      'accept-encoding': 'identity',
      'user-agent': 'Parkfairy-Calendar-Sync/1.0',
    },
  };
  return new Promise<Answer>((resolve, reject) => {
    const fail = (error: unknown) => reject(asRefusal(error, signal));
    const req = request(settings, (res) => {
      const status = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = res.headers.location;
        res.resume();
        if (!location || !URL.canParse(location, url)) return reject(new FetchRefused('httpError'));
        return resolve({ kind: 'redirect', location: new URL(location, url).toString() });
      }
      if (status !== 200) {
        res.resume();
        return reject(new FetchRefused('httpError'));
      }
      const encoding = res.headers['content-encoding'];
      if (encoding && encoding !== 'identity') {
        res.destroy();
        return reject(new FetchRefused('notCalendar'));
      }
      const declared = Number(res.headers['content-length'] ?? 0);
      if (declared > FETCH_MAX_BYTES) {
        res.destroy();
        return reject(new FetchRefused('tooLarge'));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > FETCH_MAX_BYTES) {
          res.destroy();
          reject(new FetchRefused('tooLarge'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ kind: 'body', text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', fail);
    });
    req.on('error', fail);
    req.end();
  });
}

function asRefusal(error: unknown, signal: AbortSignal): FetchRefused {
  if (error instanceof FetchRefused) return error;
  const code = (error as { code?: string }).code;
  if (code === 'EBLOCKED') return new FetchRefused('blockedAddress');
  if (signal.aborted || code === 'ABORT_ERR' || code === 'ETIMEDOUT') {
    return new FetchRefused('timeout');
  }
  return new FetchRefused('unreachable');
}
