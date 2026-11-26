import { createHash } from 'node:crypto';

import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerRequest } from '@nestjs/throttler';

const MINUTE_MS = 60_000;
/**
 * Reads of one feed address a minute. Calendar services read a feed every few minutes at most; this
 * stops one leaked address being read in a loop, without counting the many feeds Google or Apple
 * fetch from the same few addresses against each other (security review, 5A.7).
 */
export const FEED_READS_PER_MINUTE = 30;

/** The feed's own limit, counted per address of the feed (its secret hashed), not per visitor. */
@Injectable()
export class FeedThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(request: Record<string, unknown>): Promise<string> {
    const file = (request.params as { file?: unknown } | undefined)?.file;
    return Promise.resolve(
      `feed:${createHash('sha256')
        .update(typeof file === 'string' ? file : '')
        .digest('hex')}`,
    );
  }

  protected override handleRequest(request: ThrottlerRequest): Promise<boolean> {
    return super.handleRequest({
      ...request,
      limit: FEED_READS_PER_MINUTE,
      ttl: MINUTE_MS,
      blockDuration: MINUTE_MS,
    });
  }

  protected override generateKey(_context: ExecutionContext, tracker: string, name: string) {
    return createHash('sha256').update(`feed-${name}-${tracker}`).digest('hex');
  }
}
