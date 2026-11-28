// No zod here on purpose: client components (the owner's decline form) import this subpath
// (`@parkfairy/contracts/request-rules`), and the schemas would ship zod to the browser.

/** How long the owners have to answer at most; never past the stay's start (5A.8). */
export const REQUEST_ANSWER_HOURS = 24;
/** No request for a stay that starts sooner than this: nobody could answer it in time. */
export const REQUEST_MIN_LEAD_MINUTES = 30;
/**
 * When the card is paid for or authorised, the stay must still be this far off: a hold made 30
 * minutes ahead and kept (#37) would otherwise become a request nobody can answer in time.
 */
export const REQUEST_MIN_ANSWER_MINUTES = 15;
/** Open requests one driver may have at a time, so nobody sits on many spaces unpaid. */
export const OPEN_REQUESTS_MAX = 3;
/** How long an owner's acceptance holds a request while Stripe takes the money. */
export const REQUEST_ACCEPT_CLAIM_MINUTES = 2;

/** What an owner may say when declining (#96): a set list, no free text. */
export const DECLINE_REASONS = ['space_unavailable', 'vehicle_wont_fit', 'other'] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

/**
 * Why a request ended without a booking, as kept on it: an owner's reason, nobody answering in
 * time (`no_answer`), or the listing taken down by support meanwhile (`listing_unavailable`).
 */
export const REQUEST_END_REASONS = [
  ...DECLINE_REASONS,
  'no_answer',
  'listing_unavailable',
] as const;
export type RequestEndReason = (typeof REQUEST_END_REASONS)[number];

/** Whether a stay starting at `start` may still be asked for at `at`, with `minutes` to spare. */
export function requestLeadIsEnough(
  at: Date,
  start: Date,
  minutes: number = REQUEST_MIN_LEAD_MINUTES,
): boolean {
  return start.getTime() - at.getTime() >= minutes * 60_000;
}
