# Project memory

Things that are true about this project and not obvious from the code. Read this before
starting work; add to it when you learn something the next person (or agent) would
otherwise rediscover the hard way. Keep entries short, dated, and with the _why_.
Feature status lives in [progress.md](progress.md), not here.

## Product context

- Parking marketplace for Greece/EU: drivers book spots, owners list facilities, admins
  moderate. Source plan: `parking-marketplace-plan.md` (kept outside the repo).
- Launch locales: Greek (`el`, default) and English (`en`). Time zone `Europe/Athens`.
- Non-negotiables for every feature: **secure, performant, accessible (WCAG 2.2 AA),
  internationalized**, with **unit tests and a smoke test**. See the Definition of Done
  in [progress.md](progress.md).

## Open product decisions (block Phase 2+ schema work)

From plan §15 and the decisions form. Answered by the product owner on 2026-10-29 (#1–#2) and
2026-10-31 (#3–#17):

1. ~~Pooled capacity or separated?~~ **Named spaces**: every space is individually
   identified (`parking_spaces.label`) and bookings will reserve one specific space.
2. ~~Booking granularity; min/max duration?~~ **30-minute steps, 30 minutes to 30 days**
   (`BOOKING_STEP_MINUTES`, `MAX_BOOKING_DAYS` in contracts). Opening hours apply now: a
   listing must be open for the whole stay.
3. ~~Charge immediately or authorize/capture? Hold duration and late-payment policy.~~ **Charge
   in full at booking; a space is held for 10 minutes while the driver pays.** If a payment
   succeeds after the hold ran out (how we read "late payment"), the booking stands if the
   space is still free, otherwise the driver gets a full refund.
4. ~~Cancellation/refund policy; when owners become eligible for payout.~~ **Each owner picks
   from two or three set policies (#16); an owner can be paid 24 hours after the stay ends.**
5. ~~Owners: individuals, businesses, or both?~~ **Both from day one.** A listing goes live
   after a Stripe check, admin approval and proof of the right to rent.
6. ~~Exact Stripe Connect funds flow and Greek/EU compliance obligations.~~ **Separate charges
   and transfers**, so Parkfairy is ultimately liable for chargebacks. Parkfairy earns a
   commission from the owner's share (#15). An accountant and a lawyer confirm the legal and
   tax rules before Phase 4 starts (#18).
7. Stay across a clock change: **real elapsed time**, as pricing works today.
8. Booking without an account: **no, an account is required.**
9. Who picks the exact space: **the driver, from a list.** Two drivers can go for the same
   space, so the booking flow needs a "just taken" state.
10. Gap between bookings on one space: **the owner chooses none, 30 or 60 minutes.**
11. Overstays: **the owner reports it and support handles it.** No automatic charge at launch;
    the terms say what the driver owes and the next driver is refunded.
12. Price rules at launch, on top of the hourly rate and daily cap: **weekend rates, day and
    night rates, long-stay discounts, per-space prices and dated prices** (#17).
13. Two-factor recovery: **support removes it after an identity check**, as an audited admin
    action with an email to the address and a written procedure.
14. Personal data retention: **the adviser sets the periods** (#18).
15. ~~Commission rate.~~ **10% for now, and easy to change later.** So a stored setting rather
    than a constant in code, and each booking keeps the rate it was sold at, so a change never
    rewrites past bookings or payouts.
16. ~~Which cancellation policies owners choose from.~~ **All three:** full refund until 1 hour
    before the start; full refund until 24 hours before; full refund until 24 hours before and
    50% until the start. Whether the 14-day withdrawal right changes these is in #18.
17. ~~How price rules combine.~~ **For each half hour the most specific price wins: dated, then
    weekend, then day or night.** A long-stay discount and the daily caps never stack: the driver
    pays whichever total is lower. Where spaces in one listing cost different amounts, search
    shows "from" the cheapest free space, and the listing page shows each space's price.

Answered by the product owner on 2026-11-02, for owner onboarding:

20. Where the owner journey ends for now: **at submitted.** No admin screen until Phase 5; staff change
    a listing's status by hand in the database. The owner side still handles `changes_requested`
    (note shown, fix, resubmit), because status emails were asked for too.
21. How an owner places a facility: **Mapbox now**: address search and a draggable pin, with typed
    coordinates and "use my location" alongside (WCAG 2.5.7 rules out drag-only input).
22. Tax details: **collected now**, encrypted, on the fields DAC7 names, and adjusted when the adviser
    answers #18. Payout account details wait for Stripe in Phase 4.
23. Also in this round: **the full price rules (#17), status emails and one reminder email.**

Answered by the product owner on 2026-11-03, for closures and special hours:

24. Who can change them, and when: **the owner, at any status, with no new review.** They only change
    when drivers can come; nothing staff checked changes, and a live listing needs them most.
25. What one entry says: **a date range, either closed all day or open one set of hours each day.**
    It replaces the weekly hours for those days, midnight to midnight.
26. What drivers see: **upcoming dates and hours on the listing page, never the owner's note.** Text
    changed on a live listing skips review, so none of it goes public.
27. Closing days that already have bookings (Phase 3): **refused until the owner cancels those
    bookings**, each driver fully refunded, so nobody arrives at a closed gate.
28. Closed hours inside a day, asked for the same day: **both** a break in the weekly hours (per
    weekday, e.g. closed 14:00–17:00) and, on a dated entry, "closed from … to …" with the weekly
    hours around it.
29. Several listings: **the owner chooses which of their listings get a listing's closures, all of
    them included.** Built as copying: the entries are added to each chosen listing.

Answered by the product owner on 2026-11-04:

30. Weekly hours can be copied too: **to the owner's drafts and listings sent back only**, since a
    listing with staff or live has hours staff have checked. The copy replaces the target's week.
31. The listing page keeps showing **every upcoming closure**, after the security review pointed out
    that a private owner's closed dates may say when their home is empty. #26 stands as it was.
32. The spring-forward night's 03:00 and 03:30 arrivals stay on offer, refused with the usual error
    for a short stay (1.16): one night a year, and the error explains it.

Answered by the product owner on 2026-11-08, for booking (Phase 3):

33. Before payments exist, a hold becomes a booking through **a stand-in Confirm that charges
    nothing, on a local run only** (`bookingWithoutPayment`: `BETTER_AUTH_URL` is loopback, as for
    files instead of S3). Elsewhere the API refuses holds (`BOOKING_UNAVAILABLE`) and the listing
    page still says booking is coming (`ParkingListingDetail.bookingOpen`). Phase 4 swaps the
    press for Stripe.
34. Owners cancel bookings **on a bookings page per listing** (`/owner/listings/:id/bookings`); the
    refusal on the closures and hours pages links there. Calendar and earnings stay in Phase 5.
35. The owner sees **the driver's account name and number plate**. The plate is asked for when
    confirming; it is personal data, on the Phase 6 retention list.
36. Booking emails: **all four**: to the driver when confirmed and when cancelled (by either side),
    to the owner for a new booking and when a driver cancels.

Answered by the product owner on 2026-11-08, after the reviews:

37. Confirming works **only while the 10-minute hold runs.** After it the driver chooses the space
    again. Since running over now costs the hold, the time limit must be adjustable (WCAG 2.2.1): the
    booking page offers "Keep it for 10 more minutes" (`POST /bookings/:id/extend`, from now, at most
    `HOLD_MAX_EXTENSIONS` = 10 times) and warns two minutes before the end, without moving the
    focus. One hold per driver still holds, so keeping one ties up one space at most. Decision #3's
    late payment is Phase 4's, settled where the payment arrives, not by the driver's press.
38. A stay **already under way can't be cancelled by the owner;** support handles it. So closing the
    rest of today over a driver already parked is refused, and nobody's car is shut in.
39. Owners see the driver's name and plate **from the moment of booking**, not only near arrival.
    How long they stay is the Phase 6 retention review's.

Answered by the product owner on 2026-11-09, for the rest of Phase 3:

40. Drivers search by address with **suggestions while typing** (Mapbox Search Box). Built through our
    API rather than from the browser, so the token stays on the server, the search page's CSP needs
    nothing for it, and every billed call sits behind our limits. Text that was never picked from the
    list (or typed without JavaScript) is looked up once by the server, which redirects to its
    coordinates.
41. Search results get **a map on request** ("Show the map"), with Mapbox allowed on the search page
    only. Pins are numbered as the list is.
42. Built **without a Mapbox token**: unit tests mock Mapbox, the smoke suite covers the page with no
    token (no address field, no map, everything else working). The first real run waits for a token.
43. The 3.1 leftovers in the same round: the sign-up link keeping `?next=`, the missing tests, the
    accessibility advisories, per-account hold limits (L2), a cap on booking emails to one owner (L3)
    and **the listing's name and address copied onto each booking** (L6), so text changed on a
    listing sent back never reaches drivers unreviewed.

Answered by the product owner on 2026-11-10, after the reviews:

44. The owner-email cap (L3) **stays as built**: a driver who books and cancels three times in a day
    uses it up, and their next real booking then shows on the owner's page without an email. A rare
    abuse case, and the driver still gets all of theirs.
45. The results map gets **"Show all results" and cooperative gestures**: one press refits every pin
    (a way back without dragging; the list stays the equivalent), and on touch one finger scrolls the
    page while two move the map, with the hints in both languages.

Answered by the product owner on 2026-11-11, to start Phase 4:

46. Phase 4 starts **in Stripe's test mode before #18 and #19 are answered.** What they decide (VAT
    on the commission, who issues the driver's receipt, the withdrawal right, how long funds may be
    held and so the booking horizon) stays configurable, and nothing takes real money until both
    are answered.
47. Built **without Stripe keys**, as the address search was (#42): tests mock Stripe, the smoke
    suite runs without keys (local runs keep the stand-in Confirm of #33 when Stripe isn't
    configured), and a "try with the real thing" list waits for test keys.
48. Owners get **Express** connected accounts: Stripe hosts the identity checks and bank details,
    and the platform keeps control of when transfers go (24 hours after the stay, #4).
49. Drivers pay in **an embedded Payment Element** on the booking page, not a redirect to Checkout.
    So the booking page's CSP allows Stripe's scripts and frames, and its accessibility and Greek
    are ours to check.

Answered by the product owner on 2026-11-12, for refunds and transfers (4.2):

50. On a partial refund, **the commission is 10% of what's kept**, and the owner gets the rest of
    it (a €20 booking, €10 refunded: €1 to Parkfairy, €9 to the owner).
51. **Parkfairy bears Stripe's processing fee, from its cut**: owners get exactly 90% of what's
    kept. On a very small booking the margin can go negative.
52. A transfer due to an owner whose account Stripe has restricted since **waits and is retried**
    once the account is active again, with support alerted when it has waited a few days; the
    owner's pages say payouts are on hold until Stripe has what it needs.

Answered by the product owner on 2026-11-13, for co-ownership:

53. **A whole listing is co-owned**, with all of its spaces: not single spaces.
54. **Payouts are split by shares**: each co-owner has a percentage and a Stripe payout account of
    their own, and each stay's transfer is split between them. Bookings wait until every co-owner
    with a share can be paid.
55. **A co-owner can do everything but remove**: edit the listing, prices, hours and closures, see
    and cancel bookings, invite others. Only the primary owner removes co-owners, sets the shares
    and deletes the listing.
56. **Co-owners are added by email invite**: the person signs in or signs up, and accepts. Invites
    expire after 7 days and can be withdrawn.

Answered by the product owner on 2026-11-13, for disputes (4.3):

57. **A lost dispute is decided case by case**: support decides in Stripe who bears it (the
    owners, from their payouts, or Parkfairy); the app records it and alerts support.
58. **An open dispute holds that booking's payout**: if the owners haven't been paid yet, their
    transfer waits until the dispute is settled; other bookings' payouts go on.
59. **Evidence is prepared automatically**: the booking's facts go to Stripe when the dispute
    opens; support can add more in Stripe's dashboard.
60. **Nothing automatic happens to the driver's account**: the dispute is recorded on the booking,
    and any action is support's.

Answered by the product owner on 2026-11-15, for handing over the primary role:

61. **Two steps**: the primary offers, the co-owner accepts (7 days, withdrawable, declinable).
62. **The old primary stays as a co-owner**, keeping their share and losing removal, shares, deeds
    and deletion.
63. **The new primary needs details and tax, an active payout account, and room under the listing
    limit**, checked at the offer and again at the accept.
64. **The deeds, status emails and deletion go with the role** (`parking_locations.owner_id` moves
    with it). Status emails still go to the primary alone.

Answered by the product owner on 2026-11-15, to start Phase 5:

65. **The owner side comes first**: calendar, bookings across listings, earnings. Admin approvals
    follow.
66. **The admin screens are a separate app** on their own origin and CSP, so a flaw in the public
    pages can't reach staff screens. It costs its own deployment, auth cookie setup and shared UI
    plumbing (`packages/ui`); the API stays one (`@Roles('admin')` plus MFA).
67. **Staff see an owner's tax values masked** (last three characters, as the owner sees them); the
    full number never leaves the encrypted store through admin screens.
68. **The audit log is an append-only table** written in the action's own transaction, the database
    refusing updates and deletes, browsable and filterable in the admin app.

Our readings for co-ownership (2026-11-13), not asked; change any that are wrong:

- **The primary owner is the listing's `owner_id`**, as before; every owner, the primary too, has a
  row in `listing_owners` with a share. The primary starts at 100%.
- **Shares are whole percentages adding up to 100**, set by the primary for everyone at once. A new
  co-owner joins at 0%: they help run the listing, and are paid once the primary gives them a share.
- **A booking's payees are copied when it is confirmed** (not at the hold, which may never book):
  a share changed, an owner joining or leaving, changes only bookings confirmed after.
- **Each payee is paid on their own**, 24 hours after the stay: one whose account is restricted
  waits alone (#52). The owners' 90% is split by largest remainder, the primary first on a tie.
- **A listing is bookable while every owner with a share can be paid**; an owner at 0% needs no
  payout account.
- **Every owner hears of bookings** (new and cancelled), each under the per-driver cap (L3).
- **An invite is accepted only by an account with that verified address**, so a forwarded link
  is no use to anyone else. Accepting makes an owner profile if the person has none. At most 10
  owners and pending invites together per listing; one live invite per address per listing.
- **Co-owners can leave**; the primary can't (they would delete the listing, or hand it over
  later). Any owner may withdraw an invite they sent; the primary, any invite.
- From the reviews (2026-11-13):
  - **Paid means reported (#22)**: a share above 0 only for an owner whose details and tax are in
    (409 `OWNER_DETAILS_MISSING`); sending a listing in needs the primary's and every paid owner's
    too, whoever sends it, and puts each of them to staff to verify.
  - **A listing's proofs are the primary's**: a deed or a lease names people and their tax
    numbers. Co-owners may add one, but not open or remove one (403 `PRIMARY_ONLY`), and see
    each by its kind: its file name is null to them (2026-11-15).
  - **Co-owners see each other's names only**: addresses and Stripe's state are the primary's to
    see (and each owner's own). An invitation's address is shown to the primary and to whoever
    sent it.
  - **Invites are capped**: two a week to one address on one listing (invite, withdraw, invite is
    an inbox no one asked to fill), twenty a day from one owner across their listings, counted
    under the inviter's profile lock (409 `TOO_MANY_INVITES`, with `limit: 'day' | 'address'`).
    A removed or leaving owner's open invites are withdrawn with them, so nobody comes back in
    through one. A co-owner's try at an address that is an owner's or already invited is kept as
    a withdrawn invite and counts: else asking would tell them whose address it is, for free.
  - **The invite email carries nothing an owner typed** (2026-11-15): not the inviter's name, nor
    the listing's (a draft's name is free text nobody reviews, sent from our address to someone
    who never asked). The invite page names the listing once its reader has signed in. It is
    written in the language of the account at that address if it is confirmed, else in the
    inviter's choice.
  - **A share sends its owner to staff**: given a share, an unverified owner becomes pending, as
    a submission makes them (the listing may be live already). The refusal names whose details
    are missing (`owners` in the 409), so the form says it at their field.
  - **Co-owners get no onboarding reminder**: they have nothing of their own to finish.
  - **A share keeps the details complete** (2026-11-15): while an owner has a share above 0 of a
    listing that is with staff or live (not a draft or one sent back, which pay no one, and whose
    sending in checks every paid owner's details), a profile save that would leave "About you" or
    the tax step undone is refused (409 `PROFILE_HAS_SHARE`: a field emptied, or a switch of kind,
    which drops the birth date or registration number). Why: bookability counts payouts, not
    details, so otherwise a paid owner could unreport themselves and the DAC7 data (#22) would go
    missing under live bookings. A value can still be replaced. The way out is the share going
    back to 0% (the primary's call for a co-owner); a primary owner, whose share can't fall, asks
    support. The share check (`unreported`) and the save lock the same profile row with
    `FOR NO KEY UPDATE` (in id order): not `FOR SHARE`, which the callers' later `verification`
    update would upgrade, and two of them deadlock. `listing-owners.integration.test.ts` holds one
    side's lock in a second transaction to prove each waits for the other. A direct database edit
    can still empty the details; sending in checks them again.

Our readings for the handover (2026-11-15), not asked; change any that are wrong:

- **Two emails, no third.** The co-owner is mailed when offered the role and the old primary when
  it is accepted; the one who accepts has just pressed the button. Neither carries a name (nobody's,
  nor the listing's): the link opens the owners page, which names them once signed in. The offer
  email goes at most once a day per listing and co-owner (a dedupe key with the UTC date), so
  offering and taking back is no way to fill an inbox; the page always shows the offer.
- **Offers that came to nothing are purged after 30 days, accepted ones are kept** (the record of
  who handed a listing over; `listing_handovers` restricts deleting either profile, for Phase 6).

Our readings (2026-11-08), not asked; change any that are wrong:

- **One hold per driver.** A new hold lets the driver's earlier ones go, so one account can't sit
  on many spaces; pressing Book twice takes the same space again. Holds are 10 a minute per visitor.
  The release before the insert can't see a press made at the same instant, so a partial unique
  index (`bookings_one_hold_per_user_idx`, 0016) refuses the second and the service retries it,
  which then lets the first go (the race test runs three drivers' pairs at once).
- **A cancel never gives back less than the driver was shown:** the page sends the refund it
  quoted, and if the start has come nearer and less comes back now, the API refuses
  (`REFUND_CHANGED`, with the new amount) and the question asks again with it.
- **A driver cancels until arrival**, refunded by the policy stored on the booking. "Until 24 hours
  before" includes the 24th hour; half of an odd amount rounds up, for the driver. Under way, it's
  support's (Phase 5). **The owner cancels only before arrival** (#38), always in full.
- **No changes to a booking:** cancel and book again. **Owners can't book their own listings**
  (`OWN_LISTING`): it would be a payout to oneself in Phase 4.
- **Plates are read as the car shows them:** Greek capitals that look Latin become Latin
  (ΙΚΒ-1234 = IKB1234), accents, spaces, dots and hyphens go, 2–10 letters and digits remain.
- **The price is the one quoted at the hold,** however often it is kept longer.
- **The gap is stored on each booking**, so an owner raising it changes only later bookings.
- A listing with no cancellation policy (none that was sent in) books under `oneHour`, the most
  generous.

Still open, both waiting on people outside the project:

18. For the accountant and lawyer, before Phase 4: VAT on parking and on commission; who issues
    the driver's receipt (myDATA); DAC7 seller reporting (the directive names parking spaces);
    whether the 14-day withdrawal right covers dated parking bookings (the Art. 16(l) exception
    covers leisure services, and we found no ruling on parking); retention periods; terms of
    service; whether Parkfairy may hold drivers' money until payout.
19. For Stripe, with the eligibility check in Phase 4: how long a platform may hold funds.
    Charging at booking, stays up to 365 days ahead (`MAX_START_AHEAD_DAYS`) and paying owners
    after the stay mean holding a driver's money for over a year. Stripe's docs give no limit
    for separate charges and transfers but advise against holding funds arbitrarily (checked
    2026-10-31). If this is a problem, the simple fix is a shorter booking horizon.

## Architecture decisions

- **2026-10-28 · One identity system.** Better Auth only. The web app hosts `/api/auth/*`;
  the API builds the _same_ instance from `@parkfairy/auth` just to verify sessions, with
  `disableRefresh` (only the web app can send the refreshed cookie back). No cookie cache:
  sign-out and role changes must apply on the next request.
- **2026-10-28 · Same-origin API.** Browsers call `/api/v1/*` on the web origin; Next.js
  rewrites to Nest. No CORS needed. If the API is ever exposed directly, set `API_CORS_ORIGINS`.
- **2026-10-28 · Roles.** `users.role` is only `user | admin` (platform staff). Owner
  capability will come from owner profiles (Phase 2), so one account can drive and own.
  Admin routes also require `twoFactorEnabled`.
- **2026-10-28 · No Better Auth admin plugin.** Privileged actions go through the Nest API
  so they get authorization checks and audit logs in one place.
- **2026-10-28 · Contracts are Zod.** `packages/contracts` schemas are registered as named
  OpenAPI components; the API parses responses through them (strips unlisted fields); the
  client in `packages/api-client` is generated from the emitted document (committed; CI
  checks drift). `nestjs-zod` was not used because it does not support NestJS 12.
- **2026-10-28 · Validation messages are i18n keys**, never English (`VALIDATION_MESSAGES`
  in contracts → `Validation.*` in the catalogs). API error bodies carry a stable `code`;
  UIs translate codes, never display server text.
- **2026-10-28 · Strict nonce CSP.** `apps/web/proxy.ts` sets a per-request nonce. Cost:
  every page renders per request (no static HTML caching). Accepted for security; revisit
  for marketing pages if needed. `style-src` allows `'unsafe-inline'` because React style
  attributes cannot carry nonces.
- **2026-10-28 · Locale stored on the user** (`users.locale`, set at sign-up and when
  switching language) so emails/notifications can be localized later.
- **2026-10-29 · All UI is shadcn/ui** (product owner's rule). Components are the canonical
  registry source (`new-york-v4`) in `packages/ui/src/components/`. Usage-specific behaviour
  goes at the usage site (e.g. `FormField` drops `FieldError`'s `role="alert"`). The only
  edits to the copies are accessibility fixes every use needs, each marked `// Parkfairy:`
  so a diff against the registry explains itself (focus rings that reach 3:1, focus visible
  in forced-colors mode, readable invalid input text). shadcn monorepo layout: `components.json`
  in `packages/ui` and `apps/web`, and ui files import each other as `@parkfairy/ui/...`
  (package self-reference; works in tsc, Vitest and Turbopack).
- **2026-10-29 · Theme comes from a cookie, not a script.** `theme` cookie (`light`/`dark`;
  absent = system) → the root layout renders `<html class>`; "system" is pure CSS
  (`prefers-color-scheme`). No flash, works without JS, and nothing new for the nonce CSP.
  Not `next-themes`: it injects an inline script (needs the nonce plumbed through a client
  component) and needs `suppressHydrationWarning`. Pages render per request anyway; if some
  pages become static later, an explicit theme there needs a hashed inline script instead.
  The cookie lives 1 year: a consent-exempt "UI customisation" cookie under ePrivacy, but
  persistence beyond the session must be disclosed. It is listed for the cookie notice in
  progress.md (Phase 6 privacy review).

- **2026-10-29 · Public catalogue.** Published listings are `@Public()` reads
  (`/v1/parking/featured|search|:slug`); drafts and unknown slugs share one 404
  (`LISTING_NOT_FOUND`). Web pages are server components that call the API at `API_URL`
  (`lib/api.server.ts`, no cookies forwarded), never the database, so search, availability
  and pricing rules live in one place. Those calls forward the visitor's `X-Forwarded-For` (so
  the API rate-limits per visitor, as for the `/api` rewrite), time out after 4 s, and turn API
  failures into translated "unavailable" states. Featured listings are cached 5 min
  (`unstable_cache`, tag `featured-parking`: revalidate it when owners edit listings).
- **2026-10-29 · Rate limits in Redis.** The API's throttler (120/min per client) and Better
  Auth's limits keep their counters in Redis (atomic Lua scripts mirroring the in-memory
  stores), so they hold across instances; `REDIS_URL` is required for the API in
  production (web and API). If Redis fails: the API's general throttler lets requests
  through (failing closed would turn a Redis outage into an API outage), but Better Auth's
  limits fall back to a bounded per-process memory store, because they are the only
  brute-force control on passwords and two-factor codes and an attacker must not be able to
  switch them off by upsetting Redis. Better Auth keys contain the raw request path (counted
  before routing, attacker-sized), so they are sha256-hashed. The API's two keys share a hash
  tag (`throttle:{name:key}:hits|blocked`) for Redis Cluster. The web client never queues
  commands (its fallback is the memory store, so there is no free pass); the API client
  queues only until the first connection, then fails at once while Redis is away. Both drop
  a hung connection after 1 s without data (`socketTimeout`): a failover without a reset
  otherwise made every request wait the 500 ms command timeout for minutes. Failures are
  logged at most every 10 s.
  Integration tests count in memory, except `rate-limit.integration.test.ts` (Redis
  database 15, refuses to flush a remote or default database).
- **2026-10-29 · Worker shutdown** is checked by `pnpm --filter @parkfairy/worker
check:shutdown` in CI (Linux); Windows cannot deliver SIGTERM, so it skips locally.
- **2026-10-29 · Rate-limit keys need the proxy chain right.** Server-side calls and the
  `/api` rewrite both reach the API from the web server, so per-visitor limits depend on
  `X-Forwarded-For`. Next.js adds nothing to an existing header (it only fills a missing
  one), so the API's `TRUST_PROXY` must be the **web servers' addresses** (or "loopback"),
  never a count of the proxies in front of the web app: counting the web server as a hop
  trusts a visitor-chosen value. The first proxy must overwrite or append the header, and the
  web app's `TRUSTED_PROXIES` must list that proxy chain. Both are required in production
  so nobody ships the permissive defaults by accident; `TRUST_PROXY=true` is refused there
  (Express would take the visitor-written left-most entry), and `TRUSTED_PROXIES` entries
  must be IPs or CIDRs (Better Auth silently drops anything else, which trusts visitors
  again). `TRUSTED_PROXIES=none` makes Better Auth trust a single forwarded value, so it is
  safe only behind a platform that overwrites `X-Forwarded-For` with the client address,
  or locally. Locally everything shares 127.0.0.1.
- **2026-10-29 · Sessions are refreshed through the auth handler, not in server
  components.** Server components cannot set cookies, so a Better Auth refresh during an RSC
  render extended the session in the database but not the cookie, and users were signed out
  7 days after signing in however active. `getSession` passes `disableRefresh`; when the
  daily refresh is due (`lib/session-refresh.ts`), the layout renders `<SessionRefresh>`,
  which fetches `/api/auth/get-session`, whose response renews the cookie. The layout uses
  `getLayoutSession`: if the lookup fails, the page renders signed out instead of erroring.
- **2026-10-29 · Two-factor enrolment** lives on the account page (password again → QR +
  typed key → first code → backup codes shown once; turning it off asks for the password).
  Enabling, verifying and disabling each rotate the session cookie, so the smoke test uses
  its own account, never the shared one. Switching two-factor on or off also ends the user's
  other sessions (`hooks.after` in `packages/auth`): admin routes check the user's flag, so a
  session that never passed a second factor must not inherit it. Backup codes work at
  sign-in (`/two-factor`, "Use a backup code instead"), once each. After 10 wrong codes the
  account locks for 15 minutes (`TWO_FACTOR_LOCKOUT` in contracts configures Better Auth and
  the message). The steps load on intent, so the account page doesn't ship zod and the QR
  encoder until someone starts a change.
- **2026-10-30 · Account emails.** Sign-in needs a confirmed address, and the emailed link
  confirms without opening a session (`autoSignInAfterVerification` stays off): a stranger can
  sign up with someone's address, and clicking must not put its owner inside an account whose
  password the stranger knows. The link opens our page and a person presses a button, because
  mail scanners fetch links: pointed at Better Auth's GET, a scanner would confirm the stranger's
  account. Sending happens in the web process inside `after()`, not through
  BullMQ, because these jobs would hold live reset links in Redis, and the person who asked can
  simply ask again. Booking emails (Phase 3) need the outbox and worker instead, since nobody
  is there to ask again. `sendEmail` must return at once: Better Auth awaits its callbacks, so
  a slow send would reveal whether an address has an account. Links are rebuilt in
  `packages/auth` so a request's `callbackURL` never reaches an email. Emails leave out the
  account name, which is free text a stranger would get to put in front of the address's owner.
  Each recipient has a cap per kind of email (`RECIPIENT_LIMITS`, counted on the inbox, so
  `+tags` and Gmail dots don't multiply it), because Better Auth's limits are per client and
  every sign-up with a taken address mails its owner. Each kind also has a site budget per clock
  hour (`SITE_LIMITS`), separate so sign-up floods can't stop resets. Reset tokens are hashed at
  rest (`verification.storeIdentifier`), and a reset deletes the user's other verification rows:
  Better Auth consumes only the token used, so a thief's saved link would undo the recovery. The
  password-changed email links to the reset page. Resend is one `fetch` with an idempotency key
  and paced calls, no SDK. Unconfirmed accounts go after 7 days (longer than the link because
  signing in sends a new one). `users.locale` of an unconfirmed account is whatever the first
  sign-up chose, possibly a stranger; nothing better is known then.
- **2026-10-30, reversed 2026-10-31 · Sign up then sign in tells a taken address from a free
  one** (401 vs 403 `EMAIL_NOT_VERIFIED`). First accepted: it comes with requiring confirmation,
  rewriting the 403 leaves real people with no idea why they can't sign in, and it is noisy (a
  miss creates an account and emails the target). The product owner then wanted it fixed. Done:
  both cases get one answer (`AuthErrors.INVALID_EMAIL_OR_PASSWORD`), whose message also tells
  someone who just signed up to follow the emailed link; the right password still sends a new
  one.
- **2026-10-31 · A date and time are picked in one field, `DateTimeField`** (product owner's
  request). The server renders a native date input and time list, because search must work without
  JavaScript and before hydration. They then give way to one `role="combobox"` button in the same
  space, with hidden inputs carrying the same four fields, so URLs and validation don't change.
  Someone using a native field keeps it until focus leaves (not on a window switch), and whatever
  was entered is read from the DOM. Their Date and Time labels are `sr-only`: visible, the row
  would be taller than the button and the page would jump. The picker (54 KiB gzip) loads on hover,
  focus or press, and a press that can't load it brings the native fields back. Combobox, because
  a button can't carry `aria-invalid`. Days reach the calendar as noon UTC with `timeZone` set, so
  a visitor anywhere picks the Athens day; "today" is Athens' too.
- **2026-11-01 · `FocusHeading` takes the focus only from nothing in particular:** `body`, where it
  falls when a form goes, or `#main-content`, where `RouteFocus` puts it. Anywhere else means
  someone moved on during a slow request or hydration, so they keep their place (WCAG 2.4.3). The
  heading then goes into a `role="status"` beside it, because a screen reader says nothing else
  for "Save your backup codes" or "Email confirmed" (4.1.3), and a tab title isn't spoken by
  itself. Every use today removes whatever held the focus first. A new use that leaves its trigger
  on the page won't get the focus, so remove the trigger or move the focus there.
- **2026-11-01 · A From picked at or past Until takes Until along** (product owner), keeping the
  length of the stay; only From does this, and without JavaScript the server's error still
  explains it. `StayFields` measures from the stay as it was when the picker first changed it, not
  from the previous step: a day, an hour and every arrow key each change From, so stepping would
  shorten the stay, and picking a later day then an earlier hour would lengthen it. That snapshot
  goes when the picker closes, so a moved Until doesn't jump back on the next visit. The screen
  reader hears about it once, from `onCloseAutoFocus`: sooner, the focus landing on the field cuts
  the message off. A stay with no length of its own (a refused URL) gets the default two hours.
  The message is screen-reader only on purpose. The accessibility review suggested a visible line
  (advisory, not an AA failure), but it would appear just after the press that closes the picker,
  moving Search or Until out from under the pointer mid-click. Sighted people see the field change,
  and the results page states the stay under its heading. Known limit: the length is on the wall
  clock, but `zonedTimeToUtc` moves a time in the spring gap forward, so on that one night a From
  of 03:00 or 03:30 with a stay of an hour or less is still refused, with the usual error.
- **2026-10-31 · Primary is darker in both themes** (product owner, on the design-system page,
  https://claude.ai/artifact/DStnsAF85ew2BoBz5PJ7mD): light `oklch(0.36 0.18 264.376)`, dark
  `oklch(0.62 0.17 257)`. `globals.css` stays the source of truth: an edit on that page does not
  reach the repo by itself. The dark value has less headroom: `primary-foreground` on it is 5.47:1
  (4.60:1 on hover), and primary text is 4.84:1 on `card` but only 3.97:1 on `muted` and
  `secondary`. No screen does that today, so keep primary text off those fills in dark mode, or
  add the pair to `tokens.test.ts` and lighten the token. Emails use the light primary too, as
  the fixed `#092c99` in `lib/email/render.ts` (product owner, 2026-11-01): mail clients can't read
  the CSS, so `tokens.test.ts` fails when `--primary` moves away from that value.
- **2026-10-31 · Whatever Postgres changes on the way in is an enumeration leak.** A lone surrogate
  in a name passed `\p{Cc}`, and `pg` rewrites it to U+FFFD, so a free address echoed a changed name
  while a taken one echoed the raw text: one request told them apart, with no timing involved.
  `SignUpInputSchema` now refuses `\p{Cs}` too (with the `u` flag that means unpaired surrogates
  only, so emoji stay). `validateSignUp` also requires the parsed name to equal the raw one: only
  the parsed copy is trimmed and the raw one is stored, so padding got past the length limit.
- **2026-10-31 · Leave `transaction` unset on the Drizzle adapter.** Better Auth runs sign-up inside
  `runWithTransaction`, a no-op only while that option is off. On, it would hold one of the web
  app's few connections through scrypt and the Redis address claim, per sign-up.
- **2026-10-31 · A free address and a taken one must look alike everywhere.** The review of that
  fix found the same leak three more ways, so all are closed in `packages/auth`: two sign-ups at
  once (the loser hit the unique index: 422 for a free address only, every time, no timing
  needed), so `create.before` claims the address in the rate-limit store and a lost claim
  throws 403, which Better Auth answers as a duplicate; sign-up and sign-in timing, covered with
  reset by `ANSWER_FLOOR_MS` (a floor hides nothing below it, so measure real work again on
  production hardware); and `createdAt`/`updatedAt` differing in about 1% of real answers. With
  Redis down the claim holds per instance. Any new user field or failure after the lookup must
  keep this true.
- **2026-10-31 · A visitor gets a share of an address's reset emails** (`VISITOR_SHARE`, 3 of 6
  an hour), or one person spends the allowance in two minutes and the owner's request sends
  nothing. Checked before the recipient cap, so what it drops spends nothing. The IP comes from
  Better Auth's `getIP`, so forged headers get as far as they do with the rate limits; when it
  can't be told, visitors share `unknown`. Accepted: two real IPs can still spend the allowance,
  but the emails they trigger reach the owner, whose links work. Data: a hash of address and IP
  in Redis for an hour, for abuse control only.
- **2026-10-31 · "Check your inbox" survives a language switch and a reload** (`useSentPanel`).
  `?sent=1` marks the state, because the title comes from the server and the switcher carries
  URL state. The address is in `sessionStorage`, per page, never the URL; it goes on the plain
  form, on sign-in and on sign-out. The URL changes through `history.replaceState`: a navigation
  would refetch and move focus, so `keepFocusThroughUrlChange` tells `RouteFocus` this one isn't.
  A link back to the plain page doesn't remount either: the hook resets itself and calls
  `router.refresh()` to get the title back. `?sent=1` with no stored address goes to the form.
  Accepted: that redirect needs JavaScript, so a copied link without it stays on the heading.
- **2026-10-31 · Password fields are `PasswordField`, with `usePasswordReveal` in the form.** The
  form calls `reveal.hide()` once validation has passed, not on the `submit` event: someone told
  their password is too short needs to go on seeing it. Hiding matters because browsers keep text
  fields in autofill history and password managers only save password fields. The button
  renders after hydration; until then `endControl` is `null`, not `undefined`, because a
  different tree around the input makes React replace it, losing focus and keystrokes on a real
  page while no test render notices. Hence the `hydrateRoot` test.
- **2026-10-30 · Sign-up is validated before the address is looked up** (`validateSignUp`,
  `hooks.before`). Only a new account reaches the insert, so anything that fails there is an
  oracle: `locale: "xx"` and a NUL in the name both did. Any new sign-up field goes through it.
- **2026-10-30 · Emails become files only on this machine.** Without `RESEND_API_KEY` they go
  to `.emails/`, and `parseServerEnv` allows that only when `BETTER_AUTH_URL` is loopback. The
  check is on the origin, not `NODE_ENV`, because smoke runs production builds locally while
  staging must never write live reset links to disk. The transport has only run against a mock
  so far: try one real send when a Resend key and verified domain exist.
- **2026-10-30 · The root error screen carries its own strings.** `app/global-error.tsx`
  shows when the root layout failed, often because a chunk could not load, so it can neither
  use the message provider nor fetch a catalog. `messages/error-fallback.ts` holds the
  `Error` namespace of each catalog; a test fails if it drifts from the catalogs.
- **2026-10-29 · Search.** Location is a curated area (`AREAS` in contracts, names in the
  `Areas` catalog) or the browser position rounded to ~100 m; PostGIS `ST_DWithin` 5 km on a
  `geography` column with a GiST index, nearest first. Opening hours are weekly wall-clock
  periods `[opens, closes)` in minutes, in the listing's IANA zone, with an exclusion
  constraint against overlaps; the API checks the stay day by day on the wall clock. Free
  spaces = active spaces until bookings exist (Phase 3 subtracts overlapping ones). Search
  reads nearest-first candidates (`<->` KNN on the GiST index) in batches of 100 and filters
  opening hours per batch, so open listings behind closed ones are still found; at scale,
  move the hours check into SQL (e.g. a minute-of-week multirange column).
- **2026-10-29 · Stay rules.** Start at most 365 days ahead (`MAX_START_AHEAD_DAYS`, which
  also keeps every date the API walks below year 10000: a year-9999 window once looped the
  API forever). The 30-day limit is measured on the Athens wall clock (a 30-day stay across
  the October change is 30 days + 1 h of real time); prices use elapsed time (a Sat→Sun day
  across that change costs a capped day plus one hour).
- **2026-10-29 · Header from the server.** The layout reads the session (`getSession`, cached
  per request) and renders the account links, so no client session fetch, no layout shift,
  and no Better Auth client on pages without auth forms (the language switcher imports it
  only when a signed-in user switches). Client components get only their catalog
  namespaces via `ClientMessages` (it replaces, not merges: list every namespace a
  subtree's client components use).
- **2026-10-29 · Pricing.** Hourly rate pro rata per half hour, rounded up to the cent; each
  full 24 h and the remainder capped at the optional daily maximum (`pricing.ts`, server-side
  only). Integer minor units throughout.
- **2026-10-29 · Listing text is not translated.** Name, address and description are in the
  owner's language (`content_locale`) and marked up with `lang`, so screen readers switch voice.
- **2026-10-29 · Demo data.** `pnpm db:seed` loads 14 fictional listings and the demo account
  (credentials in GETTING_STARTED.md). It refuses non-local databases and production because
  the password is public: the URL must name this machine (no `?host=`/`?hostaddr=`
  overrides, which node-postgres honours) and the database must carry the marker
  `parkfairy.environment = local` (set by `pnpm db:up` and the init script; CI sets it too),
  which a tunnel cannot fake. Dev Postgres/Redis listen on 127.0.0.1 only. CI seeds before
  the smoke suite; shared environments opt in to the catalogue smoke tests with
  `SMOKE_DEMO_DATA=true`.
- **2026-10-29 · Listing integrity in the database.** Slug format and length, time zone
  (Europe/Athens only until the web app formats per listing zone), and text lengths are
  CHECK constraints (migration 0005); an invalid zone would make `Intl` throw and break
  search for a whole area.
- **2026-11-02 · Owner progress is worked out, never stored.** `onboarding-progress.ts` reads what
  is saved each time, so it can't drift: a step is done when its data would pass its schema, and
  clearing a field reopens the step. Continue is simply the first step not done. Steps stay open in
  any order. The one thing kept is `updated_at`, which every step's save must touch, because the
  reminder reads it.
- **2026-11-02 · A draft is a row in `parking_locations`, not a separate table.** Name, address,
  area, point and rate are nullable, and `parking_locations_complete_check` requires them past
  `draft`/`changes_requested`, so the database still refuses an incomplete listing going live
  however it is asked. Public queries cast their rows to the complete shape on that guarantee: only
  `published` rows reach them. Status is one column; the `in_review` row keeps a real slug from the
  name (Greek transliterated), and drafts hold `draft-<id>`.
- **2026-11-02 · Fields save as they are left, except tax.** `useAutosave` sends only valid values
  that changed, one at a time and in order. Half a step therefore survives, which is the point of
  "pick up where you left off". Tax details are the exception: nothing is stored until the button,
  and saved values never come back to the browser, only their last three characters, so an empty
  field means "keep what's stored". A change of tax country needs a new number with it.
- **2026-11-02 · Tax values are encrypted in the API** (AES-256-GCM, `OWNER_DATA_KEY`) with the
  owner and field as additional data, so a value copied to another row won't decrypt. On this
  machine the key derives from the session secret, so changing that secret makes local tax values
  unreadable. Fields are those DAC7 names (checked against Revenue Ireland's guidance on 2026-11-02;
  EUR-Lex could not be fetched); the adviser confirms them under #18. Not collected: permanent
  establishments ("where available") and the payout account, which Stripe holds in Phase 4.
- **2026-11-02 · Uploads are read inside the route, not by a body parser.** Parsers run before the
  guards, so anyone could make the API buffer megabytes without an account (`read-body.ts`). Bytes
  decide the type, never the header. Every photo is re-encoded by sharp to three WebP widths, which
  drops location and camera metadata; scans uploaded as proof are re-encoded for the same reason,
  PDFs are stored as they came and only ever served as attachments. A file slightly over the limit
  is read to the end and thrown away: answering while the browser is still sending resets the
  connection, and the owner would see a network error instead of "too large". `UploadGate` limits
  what runs at once (16 uploads in all, 2 per user, 2 decoding images), because the rate limit counts
  requests per minute and one image takes 3 of libuv's 4 threads. sharp opens everything with a
  64 MP limit, proofs included: a 1.4 MB PNG decoded to 2.28 GB without one. A file's name goes in
  the URI-encoded `X-File-Name` header, never the query string, which reaches logs.
- **2026-11-03 · Every edit to a draft takes the row lock** (`edit()` in
  `owner-listings.service.ts`): it locks the row, checks the listing is still editable and touches
  `updated_at`. Submit does the same and rechecks completeness inside, so staff can't receive a
  listing whose only photo was deleted a moment earlier, and a check made before the lock proves
  nothing.
- **2026-11-02 · Photos are served by the API at content-hash URLs,** same origin, so the CSP stays
  as it was, and cacheable for ever. The route has its own limit, 1,200 a minute, because one
  results page is dozens of images and the default throttle is per route; it also stops random keys
  costing an S3 read each, which a CDN can't absorb. A 404 caches for a minute, and the year-long
  header goes on successes only. Put a CDN in front at launch. Two listings with the same
  picture share files, so deleting removes a file only when no row still uses its key. Not
  next/image: the sizes already exist, and its optimiser would do the work twice.
- **2026-11-02 · Local uploads and S3 share one interface** (`ObjectStore`), chosen by `S3_BUCKET`.
  Files on disk are allowed only on a loopback origin, as with emails. No MinIO: a new container
  for every developer and CI run, to test a thin adapter. The cost is that the S3 path has only run
  against a mocked client, so try it for real with the first deployment.
- **2026-11-02 · Status emails hang off the column, not on who changed it.** The worker compares
  `status` with `notified_status`, so a status changed by hand in the database emails the owner
  just as Phase 5's admin screen will, with nothing to add there. Each sweep is one statement that
  queues the email and marks it, so a crash can't lose or double one; the dedupe key includes the
  submission time, so a second round of review emails again. This is the transactional outbox
  Phase 3 needs: `email_outbox` holds no addresses (they are looked up when sending), and its id is
  Resend's idempotency key. Booking emails should reuse it.
- **2026-11-02 · Owner emails live in `packages/email`, not the web catalogs,** because the worker
  sends them. Plain functions rather than ICU: no plurals are needed, and it spares the worker
  next-intl. Auth emails keep their catalog text and share the layout and transport.
- **2026-11-02 · Mapbox is allowed across all of `/owner`,** not just the location step: moving
  between steps doesn't load a new document, so the policy in force is that of the page the owner
  arrived on. That still leaves someone arriving from the home page with its policy, so every link
  to the location step is a real page load (`StepLink`, `useStepNavigation`). The map itself loads
  on intent ("Show the map"): it is heavy, and each one shown is a billed map load. The strict
  `mapbox-gl-csp` build is used so no `blob:` worker is needed; its worker is
  copied to `public/vendor` at build time and served from our origin. Classic `streets-v12`, because
  the Standard style needs `wasm-unsafe-eval`. Typed coordinates and "use my location" always stay
  (WCAG 2.5.7, and the page must work with no token). Mapbox is a new processor of owners' IP
  addresses and belongs in the Phase 6 privacy review. **The map has never run:** no token existed
  when it was built.
- **2026-11-02 · How prices combine.** The most specific price wins each half hour: dated, weekend,
  night, hourly (#17), on the listing's wall clock. Length stays real elapsed time (#7), but the
  long-stay threshold reads the wall clock, like the 30-day limit, so a week across the spring change
  still earns its discount. Our reading, as #17 didn't say: a space's own rate scales everything else
  in proportion, cap included, so a space 20% dearer stays 20% dearer at night. All of that is
  `quoteStayMinor`, so a different answer changes one function. Rounding happens once per 24 hours.
  Clock changes are found by halving rather than asking `Intl` per half hour: a 30-day stay across
  50 results would be 72,000 lookups.

- **2026-11-03 · Closures and special hours are a page of their own, not a step**
  (`/owner/listings/:id/closures`), because nothing there is needed to send a listing in and, unlike
  the steps, it stays open once staff have the listing or it is live (#24). Saves go through the
  same row lock as the steps with `edit(…, { anyStatus: true })`. An entry is a date range with
  three kinds (#25, #28): other hours, closed all day, or the week's hours less a closed window.
  Days are whole calendar days on the listing's wall clock, so "closed on the 25th" also closes the
  small hours that the weekly hours give to the 24th's night. A save replaces the list, and entries
  that have ended are never sent back, so they go on the next save; the worker sweeps the rest every
  6 hours, because the note is the owner's free text (GDPR). Copying (#29) is one transaction that
  locks the targets in id order (two copies can't deadlock), each listing all or nothing: an
  identical entry counts as copied, a different one on a shared day is a clash and that listing is
  left alone. It first deletes the targets' ended entries, which nobody can see but the exclusion
  constraint still does. It has its own limit (10 a minute): it can write to 50 listings. A listing
  with staff or live keeps its `updated_at` (only drafts' reminders read it; touching it rewrites
  every index, search's GiST included). The note never leaves the owner API (#26). A first day may
  be up to two horizons back, since an entry still running is sent again on every save. Search drops
  listings closed all day on the stay's days in SQL, because a holiday closes many at once and they
  would fill the candidate batches. **Phase 3:** progress.md lists what must refuse closing time
  over a booking (#27).
- **2026-11-07 · Owner messages come from `app/[locale]/owner/layout.tsx`,** not from each page:
  a layout stays mounted across client navigation, so the catalogue travels once per visit to the
  owner area instead of with every step (`performance.smoke.ts` checks a step change's payload).
  Owner pages must not add their own `ClientMessages` for the owner namespaces again. Signed out,
  the layout adds none: `/owner` is then a landing of server components, and the catalogue is
  7–10 KB gzip of flight data no budget would notice. Page tests render inside `OwnerLayout`.
- **2026-11-07 · The Mapbox worker's file name carries the library's version**
  (`mapbox-gl-csp-worker-<version>.js`, from `mapboxgl.version` in `location-map.tsx` and the
  package in `copy-mapbox-worker.mjs`), so `/vendor/` can be cached for a year with no risk of an
  old worker beside a new library. The copy script deletes other versions.
- **2026-11-07 · A save answers with `progressOne`:** the four counts and the cover photo in one
  statement. `progressOf` (five queries at once) stays for the dashboard's many listings. Inside a
  transaction use `progressOne`: queries run in parallel on one transaction's connection were what
  `pg` warned about ("client is already executing a query").
- **2026-11-07 · Search filters on weekly hours in SQL** (`weekCovers` in `parking.service.ts`):
  the week as a minute-of-week `int4multirange` (`range_agg`, so touching periods merge and a night
  across midnight is one range) must contain the stay's wall-clock span, split where it crosses
  Sunday into Monday. The span is worked out in TypeScript once per supported time zone
  (`weekNeeded` in `opening-hours.ts`) and bound, not per row in SQL: about 15 time-zone
  conversions a candidate otherwise, and a negative wall-clock span (inside the hour the clocks
  repeat) made `int4range` throw. Listings with any closure or special hours on a day of the stay skip it
  (`exceptionDuring`) and are judged by `isOpenThroughout` alone, which stays the authority. Without
  this, an area of listings shut at that hour used up all five batches before reaching an open one.
  Any change to how weekly hours are read must change both.
- **2026-11-07 · Owner pages read only what they show:** the closures page uses
  `GET /owner/listings/:id/hours-exceptions` (name, language, entries) and, like the hours step,
  `GET /owner/listings/:id/others` for where a copy can go. `others` leaves the listing itself out,
  so pages don't filter it. Don't go back to `getOwnerOnboarding` for that list: it counts every step
  of every listing.
- **2026-11-07 · Demo closures are dated from the seed's run** (`fromDay`/`toDay` in
  `demo-data.ts`), as the contract refuses past entries and the worker deletes ended ones. CI seeds
  before every smoke run; a local seed ages, so run `pnpm db:seed` again if the search latency check
  should keep meeting one. They are on Πάρκινγκ Ερμού because no smoke test names it at those hours.
  The near-me test expects the Syntagma garage at whatever hour CI runs, so give it no closures.
- **2026-11-04 · Copying to other listings is one component, `CopyToListings`,** given its texts
  and API call by `CopyHoursExceptions` (closures, #29) and `CopyWeeklyHours` (the week, #30). They
  differ on unsaved changes: the closures page's Save stays put, so it asks for a save first; the
  hours step's Save moves on, so its `prepare` saves the week through the form's own checks and
  copies after. The week replaces the target's (an addition would mean nothing), only drafts and
  listings sent back take it (`locked` otherwise), and an empty week is refused rather than closing
  every listing it reaches (`NOTHING_TO_COPY`).
- **2026-11-03 · A break in the weekly hours is two periods on the day** (#28), read back by
  `periodsToDays` as the first and last of the day's own periods. The form allows one break a day,
  before midnight, so a night that runs past midnight with a break is three periods on one weekday
  (its small hours, morning, evening): `OPENING_PERIODS_MAX` is 21. A morning only counts as the
  night before's when it ends by the time that day opens; otherwise "closes before it opens" can't
  say it, and an untouched save once dropped the day. Known and accepted: a week open all day with a
  daily break is equally "17:00 to 14:00 every night", and reads back that way. The hours are the
  same.

- **2026-11-08 · Holds and bookings are one table, kept apart by one exclusion constraint**
  (`bookings_space_no_overlap`, migration 0015): no two rows `held` or `confirmed` on a space may
  overlap on `[starts_at, blocked_until)`, where `blocked_until` is the end plus the owner's gap
  (#10). That, never a read, is what makes the second of two drivers fail (`SPACE_TAKEN`, #9): their
  insert waits for the first and then hits it. `blocked_until` is a stored column with a CHECK,
  because `timestamptz + interval` isn't immutable and an index expression must be. A hold past its
  time still counts to the constraint until marked `expired`: the hold transaction marks the
  space's lapsed holds first (`skip locked`, since waiting there could deadlock two drivers
  releasing each other's spaces), and the worker sweeps every minute. Availability (search, the
  listing page) ignores lapsed holds by time instead (`spaceTakenDuring` in
  `parking/availability.ts`, which repeats the constraint's `status in (…)` so its index serves).
- **2026-11-08 · Locks go listing first, then booking.** A hold and a confirmation take `FOR SHARE`
  on the listing before reading its hours; the owner's hours saves hold it `FOR UPDATE` (`edit`) or
  `FOR NO KEY UPDATE` (copies), so a closure and a confirmation can't both pass their checks. The
  race test (`bookings.integration.test.ts`, "never lets a closure and a confirmation both
  through") failed 3 of 3 with the lock removed. The closing-time guard (#27, `strandedBookings` in
  `bookings/stranded.ts`) works in memory on the hours as they would be after the save, before
  anything is written, under that lock; the copies report it per listing as `booked`. Only
  confirmed bookings count: a hold isn't a booking, and its confirmation re-reads the hours.
- **2026-11-08 · Saving spaces upserts by label** (it used to delete and re-insert): a booking points
  at its space's row, and a listing staff sent back after it was live can have bookings. Removing a
  space a booking or running hold takes is refused (`LISTING_BOOKED`); one with only past bookings
  goes, and they keep `space_label` with `space_id` null. The demo seed still replaces spaces, so a
  local demo booking loses its space on a reseed.
- **2026-11-08 · The listing page's space picker** (`BookSpaceForm`) gets its labels rendered by the
  server, so it ships only `BookSpace` and `BookingErrors` and no zod; `lib/booking-client.ts`
  mirrors `BOOKING_ERROR_CODES` for that reason, and a test holds the two together. It stays mounted
  while the listing is open for the stay, even with nothing free, because a "just taken" refusal
  refreshes the page, and an unmounted form would take the message with it. With a stay, the API
  sends only the free spaces, so a garage whose first 48 are booked still offers the rest; search's
  "from" price and free count are the free spaces' (#17).
- **2026-11-08 · A booking's page says what was just done through `?done=`** (`confirmed`,
  `cancelled`): the client `router.replace`s to it, `RouteFocus` puts the focus on main, and the
  notice's `FocusHeading` takes it from there. A `done` that doesn't match the booking's status says
  nothing. The 10-minute hold shows the time it ends, with no countdown (a ticking clock either
  speaks all the time or never): `HoldTimer` warns once, two minutes before, offers to keep it for
  longer, and reads the page again when it ends, whose heading then takes the focus (#37).
- **2026-11-08 · Which spaces a stay meets is one probe per listing,** not one per space:
  `takenSpaceIds` (`parking/availability.ts`) on `bookings_taken_by_listing_idx`, a GiST on
  `(location_id, tstzrange(starts_at, blocked_until))` over held and confirmed rows (0017). Search's
  `hasFreeSpace` compares active spaces with active spaces taken, and `spaceStats` joins the taken
  set once. The first version probed each space, and as a column of a subquery Postgres ran that
  probe once per aggregate: 0.7 s for one batch of 100 garages (performance review, on 1.5M
  synthetic bookings). Keep new availability reads on that index.
- **2026-11-08 · The closing-time guard reads only what can matter,** under listing locks that
  block holds: confirmed bookings meeting the days whose entries change (`HoursChange.days`: a
  closures save diffs against what is stored, a copy names the entries it adds), never further back
  than a stay can last, each distinct stay worked out once. A new week (`saveHours`, `copyHours`,
  editable listings only) still reads them all.
- **2026-11-08 · Account names are checked when changed, not only at sign-up** (`withValidName` in
  `packages/auth`'s update hook): owners now see them (#35), and `/update-user` takes any body.
  The owner's list also caps them (`left(name, 100)`) and isolates them (`<bdi>`).
- **2026-11-08 · Answers that need a session are `Cache-Control: private, no-store`**
  (`NoStoreInterceptor`, global): plates and names must never sit in a shared cache. Public routes
  and a route's own `@Header` keep theirs.
- **2026-11-08 · The space picker loads in a bundle of its own** (`BookSpacePicker`, `next/dynamic`
  in a `'use client'` wrapper, still rendered on the server): a server page importing it directly
  shipped it on every listing view, where booking is off outside this machine. `attempt` lives in
  `lib/api-call.ts` so it brings no owner texts; the API client is `sideEffects: false`. The booking
  page checks the plate with `@parkfairy/contracts/plates`, without zod (30 KiB).
- **2026-11-08 · An owner's cancel comes back as `?cancelled=<reference>`,** whose notice takes the
  focus and names the booking: a status region inside the card went with the card, and the focus
  moving cut it off (accessibility review).
- **2026-11-08 · Booking emails go through the outbox in the booking's own transaction**, one row per
  booking, event and reader (`booking:<id>:<event>:<driver|owner>`). The payload holds what the email
  shows and nothing about people: no names, no plate. `packages/email/src/booking-emails.ts` writes
  the stay in the listing's zone, 24-hour in Greek; the layout gained label/value `details`.

- **2026-11-09 · Address search goes through our API, not from the browser to Mapbox** (#40):
  `GET /v1/places/suggestions`, `/places/retrieve` and `/places` (`apps/api/src/places`). The token
  stays on the server and the search page's CSP needs nothing for it. Mapbox has no spending cap, so
  three things stand in front of it (security and performance reviews):
  - the site's hourly budget (`MAPBOX_SEARCH_HOURLY_LIMIT`, 2,000) counts what Mapbox bills: a
    session (one UUID from the first suggestion to the pick) the first time it is seen
    (`SET … NX` in Redis), and each one-off look-up. Counting calls made it about five times too
    tight. While Redis fails it counts per instance, since the request limits then let everything
    through;
  - each visitor gets 100 calls an hour across the three routes (`PlacesVisitorGuard`, one key the
    handler isn't part of), a twentieth of the budget, so one client can't switch search off for all;
  - requests another site's page makes from a visitor's browser are refused (`Sec-Fetch-Site`
    present and not `same-origin`/`none`: an `<img>` would otherwise spend lookups from every
    visitor's own address). The web server's own calls carry no such header.

  After five Mapbox failures in a row the API answers unavailable for 30 s rather than after 3 s
  each. The API's token is `MAPBOX_SEARCH_TOKEN`; `MAPBOX_PUBLIC_TOKEN` stands in on this machine
  only, and outside it the two may not be the same: the public one reaches every browser, and making
  it work from a server would mean lifting its URL restrictions. The web shows the field and the map
  only when it has `MAPBOX_PUBLIC_TOKEN` (`lib/maps.server.ts`), so production sets both. Mapbox's
  results are for temporary use: nothing is cached or stored, answers are `no-store`, and request
  logs drop `q`, `session` and `id` along with positions (`log-redaction.ts`).

- **2026-11-09 · A place in the search URL is `place` + `latitude`/`longitude` + `placeLocale`.** A
  pick fills the position; any edit clears it. Text with no valid position (never picked, typed
  without JavaScript, or a position edited by hand) is looked up once by the page (`lookupPlace`),
  which redirects to the same search with the position, so a reload or a shared link costs no second
  look-up. Only for a search made here or typed in: from another site the page asks for a press of
  Search instead (`Search.lookupPending`). Because the position belongs to the words, the server
  renders the hidden position fields empty when there is a place and the field puts them back after
  hydration: without JavaScript an edited place would otherwise travel with the old position.
  `placeLocale` is the language Mapbox named the place in (the page's at the time), so after a
  language switch the heading marks the words with it; `<title>` can't carry `lang`. Without a token
  nothing can look a place up, so a place with no position is left out
  (`parseSearch(..., { lookups: false })`) and the search asks for an area. An area always wins.
- **2026-11-09 · The address combobox is shadcn `Input` + `Popover`, not `Command` (cmdk).** cmdk
  fixes the input's `id`, `aria-labelledby` and `aria-expanded` (always true) after its props, which
  breaks our `FieldLabel`, the error summary's `#search-place` link and the collapsed state. The
  popover is anchored with `virtualRef`, so it can load on focus without replacing the input (which
  would lose the focus), and it is the listbox itself (`role="listbox"` on `PopoverContent`, options
  only); "nothing found" and failures go to a visible status line under the field instead. It
  renders right after the field (`container`, a `// Parkfairy:` prop on `PopoverContent`): at the end
  of `<body>`, swipe navigation reached it last. Radix makes the list focusable, so a tap on its edge
  can move the focus there; the field takes it back rather than closing the list before the pick
  lands. The current option has an inset ring, as menu items do (the accent fill alone is 1.1:1). The
  API client loads with the list, on focus: imported statically it put about 4 KiB on every home and
  search visit.
- **2026-11-09 · Links into `/search` load a real page where there can be a map (`SearchLink`).** The
  CSP in force is the one of the page a visitor arrived on, and only the search page (and the owner
  area) allows Mapbox (`allowsMaps` in `lib/security/csp.ts`, built from `SUPPORTED_LOCALES`), so a
  client navigation from the home page would refuse the results map. Without a token there is no map
  and the link stays a client navigation, prefetched and quicker. The search form is a plain GET form,
  which loads a page anyway.
- **2026-11-09 · Mapbox makes every marker an image named "Map marker"** (mapbox-gl 3.34 sets
  `role="img"` and `aria-label` on any element it is given that lacks them). The results map's pins
  are links: `results-map.tsx` removes both after creating each marker, and names the pin by its text
  (the number `aria-hidden`, the full name in an `sr-only` span, the listing's name in a `lang` span of
  its own, which an `aria-label` couldn't carry). The test's fake marker copies Mapbox's behaviour.
  The map's own focus rings are in `lib/mapbox-focus.css` (both maps): Mapbox shows focus with a
  box-shadow, which forced colours drop, and the tiles are light in both themes, so the colour is
  fixed. Once shown, the map stays mounted and is only hidden: showing it again was another billed
  map load.
- **2026-11-09 · Bookings keep the listing's name, address and language** (`listing_*`, migration
  0019, L6). The driver's pages and every email read them from the booking; the owner's own pages
  still show the listing as it is now. Name and address are nullable: the backfill met listings sent
  back with their name cleared. 0019 adds, backfills and constrains in one transaction under an
  exclusive lock, which is fine before launch only: on a large `bookings`, add the column nullable,
  deploy the writers, backfill in batches outside the migration, add the CHECK `NOT VALID`, validate
  it, then `SET NOT NULL` (performance review).
- **2026-11-09 · An owner hears of one driver's bookings at most six times a day** (L3,
  `OWNER_EMAILS_PER_DRIVER_DAY`): confirmations and driver's cancellations of the last 24 hours at
  any of the owner's listings, counted on the driver's own bookings inside the transaction, bounded to
  rows with an event in the window. The owner's own cancellations don't count. Past it, the booking
  still shows on the owner's page; the driver's own emails are never capped.
- **2026-11-09 · Per-account hold limits are a route guard, not a second named throttler** (L2,
  `AccountThrottlerGuard` with `@UseGuards`): the global throttler runs before the session is known,
  on purpose, so a flood never reaches the session lookup. The guard re-runs the route's limits with
  the account as the tracker; its keys never meet the per-address ones. Each guard instance builds
  its own `commonOptions`, so a subclass's `getTracker`/`generateKey` stay its own.

- **2026-11-10 · The owner's bookings page goes by place, not page number.**
  - **Cursors:** `?after=`/`?before=` hold `<start in ms>_<booking id>` (`bookingsCursor`,
    `parseBookingsCursor` in contracts), and the answer carries `previous`/`next`. A deep page in a
    busy garage's year costs what the first does, and a booking called off on an earlier page
    shifts nothing.
  - **The query:** it compares `(starts_at, id)` as a pair. Don't add a plain bound on `starts_at`
    by hand: Postgres derives it for the index, and with both the planner multiplied their
    selectivities and read and sorted every booking left. The probe for "is there a page on the
    side we came from" is ordered outward from the place: an unordered `limit 1` was planned as a
    scan of the whole table once that side held ~1% of it. Both were measured on 1.68M bookings.
    `bookings_location_starts_id_idx` (0020) has the id last, so the pair is an exact index
    condition and the order comes from the index.
  - **The page:** a place with nothing left goes to the first page, keeping the cancel notice. A
    cancel returns to the page it was made on. Old `?page=` links are simply the first page.
- **2026-11-10 · A hold reads under the listing's lock in one statement:** `listingRulesIn`
  (`parking/listing-data.ts`) returns hours, closures and, if asked, prices as `json_agg`
  subqueries. Each read under the lock was another round trip, so the hold went from 11 to 6 and
  the confirmation from 11 to 8.
  - It must give what `openingHoursOf`, `hoursExceptionsOf` and `priceRulesOf` give: an integration
    test compares them, and any change to how hours or prices are read changes both.
  - `clearForHold` lets the driver's own holds go and expires other drivers' lapsed ones (`skip
locked`) in one statement. The two sets are kept apart (`user_id <> $user`) because both parts
    of a statement see one snapshot, and a row updated by both would get either status.
- **2026-11-10 · Resend's limit is the account's, shared by two senders.** The web app (account
  emails) and the worker (everything else) each go at one a second by default (the transport's
  `SEND_INTERVAL_MS`; the worker's `EMAIL_SENDS_PER_SECOND`), which keeps the two within
  Resend's 2.
  - The worker drains a backlog while claims come back full, for 25 s of each 30 s run. Each claim
    holds only what its pace sends in the time left, because the queue's other jobs wait behind
    it.
  - A claim whose sends all fail ends the run, so an outage spends one try of 20 emails, not of the
    whole backlog.
  - Raising the pace means raising Resend's limit first, and the web's with it.
  - **(2026-11-11) The 25 s is a deadline too, and a shutdown stops the run the same way.** The send
    in flight is aborted (`send(email, { signal })`), and it and the claim's rest go back with
    `releaseEmails`: due at once, the claim's try returned. Without it, 5 s tries, three of them
    and `Retry-After` waits of up to 30 s stretched a claim of 20 over minutes, past the platform's
    stop timeout. A send cut half way is safe to repeat under its idempotency key.
  - `releaseEmails` is for rows not yet marked sent or failed: a row `markEmailFailed` rescheduled
    is still `pending` with the same `attempts`, and would get its try back.
  - **Only a send stopped before Resend answered is given back.** One stopped while waiting out a
    refusal (`SendStopped.failure`, e.g. a spent quota's long `Retry-After`) counts as failed:
    given back, it was tried every 30 s for ever, its reason never logged. A 5 s request timeout
    means a run's first send always has an answer before 25 s, so there is no loop without tries.
  - Claims last 2 minutes (`CLAIM_MINUTES`), safely past a run's 25 s.
  - The pace's floor is 0.04 a second: below one send in 25 s the sender claims nothing.
  - BullMQ hands the processor its abort signal only when the function takes three parameters
    (`processor.length >= 3`, so keep `jobHandler`'s shape), and only `worker.cancelAllJobs()`
    aborts it: `close()` waits for running jobs but never signals them. Shutdown calls `close()`
    first, so no job starts after. A job fetched as closing began isn't tracked yet and
    `cancelAllJobs` misses it, so the process has its own `stopping` signal, aborted first.
  - The email queue's global concurrency (1) lives in Redis, set by `prepareQueue` at each start; a
    processor without one has it removed, so dropping it from the code drops it there too.
- **2026-11-10 · Greek words inside English text are marked `lang="el"`** (`greekRuns` in
  `@parkfairy/contracts/greek-runs` since 2026-11-11, for the emails; `PlaceWords` on the web).
  Mapbox falls back to Greek names, and owners type Greek into English listings; an English voice
  spells Greek letters out (WCAG 3.1.2).
  - **Owner text inside our sentences** (2026-11-11): `PlaceName` sets it in its own language with
    its runs marked, and `placeTag(text, lang)` is the `t.rich` tag for it. The tag ignores its
    chunks, so a rich tag around a name must wrap exactly `{name}`. Without `lang` (our own words
    for an unnamed listing) it is plain text.
  - **A person's own name** (a driver's on the owner's page, the account's greeting) and staff's
    review note have no language we know, but Greek script can only be Greek: marked on an
    English page, left alone on a Greek one. Names go in `PersonName` (`bdi`, isolated). Inside
    `AlertDescription`, a grid, the runs need one wrapping element or each takes a row.
  - **Emails** (2026-11-11): `marked()` in `layout.ts` escapes each run. `sentenceWith` calls a
    catalog sentence with U+E000 for the name and splits there, so the name keeps the listing's
    `lang`; it relies on the catalog only putting its argument in, unchanged (`layout.test.ts`
    checks every sentence). Owner emails carry the listing's `contentLocale` from 2026-11-11;
    older rows mark only Greek words.
  - **A run** goes from the first Greek letter to the last. It takes the punctuation and spaces
    between them, digits glued on («28ης Οκτωβρίου», «Α1») and the numeral sign («Γʹ»). A number
    after a space stays with the page.
  - **Nothing is marked on a Greek page:** Latin script there may be a brand or another language,
    and marking it `en` would be a guess.
  - **Where it applies:** the outer element keeps the listing's or the place's `lang`, and runs nest
    inside it. Inside a `Button`, wrap it in a `<span>`: the button is `inline-flex`, and loose runs
    would become separate flex items.
  - **Mapbox's attribution** is English on every page and marked so (`markAttributionEnglish`).
    mapbox-gl creates `.mapboxgl-ctrl-attrib-inner` in the `Map` constructor and later only
    replaces its `innerHTML`. A Greek `customAttribution` would need another look.
  - **The owner's address search** asks Mapbox in the listing's language, not the page's, since
    that is the language the address is saved and shown in.

- **2026-11-11 · Payments (Phase 4.1) go through one gateway, and Stripe decides nothing alone.**
  - **`PaymentsGateway`** (`apps/api/src/payments/stripe-gateway.ts`) is the only place the SDK is
    called; tests inject a fake through the `PAYMENTS` token (null without keys). Stripe's error
    messages can carry a person's details: a failure becomes `PaymentProviderError` with Stripe's
    type and code only.
  - **A booking is confirmed by asking Stripe**, never by an event's body: the webhook and the
    page's `settle` both retrieve the PaymentIntent, then `settlePayment` decides under the
    listing's lock and the booking's. Paid and still bookable: confirmed (an expired hold goes back
    to `confirmed` and the exclusion constraint decides whether the space is free). Not: refunded
    in full, with an idempotency key per PaymentIntent.
  - **Stripe is called outside transactions**: `pay` checks and keeps the plate under the locks,
    commits, then makes the PaymentIntent (idempotency key per booking) and stores it where
    `payment_intent_id is null`. A PaymentIntent made but not stored is still found by its
    metadata's booking id.
  - **The webhook's raw body** is kept by `express.raw` on its path in `configureApp`, before the
    JSON parser; the origin guard already lets cookie-less requests through to their own check.
    Events are recorded in `stripe_events` after they are handled, so one that failed half way is
    handled again on Stripe's retry.
  - **Drizzle leaves a lone table's columns unqualified**: a subquery in a single-table select
    rendered `where "owner_id" = "owner_id"` and compared the subquery's table with itself. Join
    instead, or qualify by hand.
  - **Payout accounts have a table of their own**: `owner_profiles.updated_at` is the owner's last
    change, which the reminder reads; Stripe's updates aren't the owner's.
  - **The Payment Element needs the booking page's CSP**, and a client navigation keeps the policy
    of the page it started from: every way into a booking's page loads a real page while Stripe is
    configured (`BookingLink`, `loadPage` after a hold), as maps do (`SearchLink`).
  - **The stand-in Confirm never runs beside Stripe**, even on this machine.
  - **(After the reviews) A refund is recorded before Stripe is asked**: `refunding`, under the
    booking's lock, in the same transaction that decides it (the confirming update in a savepoint,
    so a clash with another booking still ends in that write). Stripe after commit, then
    `refunded`. A `refunding` row is finished by the next look. Deciding and refunding in two
    steps let a second settle confirm the booking in between, refunded and booked.
  - **A booking confirmed once keeps its money** (`confirmed_at` set: cancelled since, too). Its
    refunds are its cancellation's, by its policy (4.2); settle refunding it would skip the policy.
  - **Only what Stripe took books**: the amount, `amount_received`, nothing refunded on the latest
    charge, and a stay not begun. Cards only (`allowed_payment_method_types`, this API version's
    name), as a method that settles days later lands after the ten-minute hold.
  - **A payment for a booking this database doesn't have is left alone**: two environments on one
    Stripe test account would otherwise refund each other's. So a booking with a PaymentIntent is
    never deleted (the stale-hold sweep skips them); erasing an account must anonymise them.
  - **A refund Stripe made but we never recorded** (`refunding` after a crash) is recorded at the
    next look from the charge's `amount_refunded`, without asking Stripe again: past the
    idempotency key's 24 hours a second refund is refused.
  - **The payment page**: the hold timer never ends the page while a payment is under way
    (`payment-progress`), going to pay renews a hold with less than half its time left (as an
    extension), the return from the bank is settled at once, and the Element is themed from our
    tokens in hex (`stripe-appearance.ts`, held to globals.css by tokens.test.ts).
- **Refunds, transfers and the ledger (Phase 4.2, 2026-11-13).** Stripe is called by the API and
  the worker, so the gateway is a package of its own (`@parkfairy/payments`), with the shares
  (`sharesOf`: 10% of what's kept, half up, #50; the owner the rest, Stripe's fee from ours, #51).
  - **Owed, then sent**: a cancellation's refund is `owed` in the cancel's own transaction, asked
    of Stripe after commit (one 3-second try while the person waits, `quick`), and `sent` with its
    id and its ledger entry. A failure leaves it owed for the worker: the cancellation stands.
    The driver's and the owner's cancel can race; the booking's lock makes one of them the cancel,
    and only that one refunds.
  - **Stripe's idempotency key lasts a day**: inside it, asking again is the same refund or
    transfer; past it (23 h, `KEY_DAY_MS`) the worker first asks Stripe what it made
    (`refundMadeFor`, `transferMadeFor`, failed and canceled refunds not counted). Stripe also keeps
    an error under a key for that day: a transfer refused while an account was restricted fails
    the same way until the day is out.
  - **A transfer's sums are kept before Stripe is asked** (`sending`, with `transfer_minor` and
    `commission_minor`, and only while the booking is still due as it was read): every retry sends
    the same. Due 24 hours after the stay (#4), to active accounts only, so a restricted owner's
    bookings never fill a sweep's page; `check-money` counts those waiting over three days (#52).
    A refund still owed holds the transfer back (what's kept isn't final till then).
  - **A refund can fail after Stripe took it** (a closed card): `refund.updated`, `refund.failed`
    and `charge.refund.updated` are read and checked with Stripe; a failed one leaves the ledger,
    a cancellation's says `failed`, and support is told. Asking again would fail the same way.
    The Stripe endpoint must send those events (with `payment_intent.*` and `account.updated`).
  - **The worker's sweeps** (queue `payments`, one run at a time over every process) page by
    `(time, id)` with the time as Postgres text (microseconds; a JS Date has milliseconds and a row
    a few microseconds past a cursor would come back every page), stop at their run's time limit or
    after three Stripe outages in a row, and back a refused row off (`money_retry_at`, five minutes
    doubling to six hours) without touching `updated_at`, which says how long it has been owed.
  - **Lapsed holds' PaymentIntents are called off an hour on** (a late payment's time, #3); one
    paid meanwhile is the webhook's to settle, and a day on support is told.
  - **The ledger** (`ledger_entries`: charge, refund, commission, transfer; one of each per booking,
    no cascade) is checked daily against the bookings for what was entered in the last two days. It
    is checked against itself, not Stripe: disputes and Dashboard refunds need 4.3's reconciliation
    against balance transactions.
  - **Alerts are error logs** with fixed messages ("refund owed for over a day", "ledger does not
    add up", "transfers waiting over 3 days", "refund failed at Stripe") until monitoring exists.
- **Disputes (Phase 4.3, 2026-11-13, #57–#60).** `payment_disputes` keeps one row per Stripe
  dispute against its booking, upserted from `charge.dispute.*` webhooks after reading the dispute
  from Stripe (the event's body is never trusted). Another app's dispute on the same Stripe account
  matches no booking and is left alone.
  - **Evidence is staged, never submitted** (#59): Stripe treats submitted evidence as final, and no
    answer by the due date loses the dispute. So the API stages the booking's facts once
    (`submit: false`, key `dispute-evidence-<id>`, only while it needs a response with nothing
    submitted), and support completes and submits it in Stripe. Staged evidence doesn't submit
    itself, so `check-money` warns of a dispute due within three days with nothing submitted.
  - **The evidence is in English, for the bank**, and leaves out the plate: support adds it if it
    helps. Logs carry ids, the reason and dates only, as a dispute's own text can carry the
    driver's details.
  - **An open or lost dispute holds that booking's payout** (#58): the transfer sweep skips a
    booking with a dispute whose status isn't `won`, `warning_closed` or `prevented`
    (`DISPUTES_RELEASED`). A lost one stays held until support decides who bears it (#57), and
    `check-money` lists those still held. Recording a dispute locks its booking, and the worker
    asks `transferHeld` again before each payee's transfer: a page read minutes before must not
    pay the rest.
  - (After the reviews, 2026-11-15) **Matched by PaymentIntent only**: every charge of ours comes
    from one, and `stripe_charge_id` has no index (an OR with it read the whole table).
    **Never staged over evidence Stripe holds** (`evidenceGiven`): Stripe keeps an answered
    error under the idempotency key for a day, so a staging that failed is retried a day later,
    by when support may have written it in the dashboard. **A settled dispute stays settled**:
    `recordDispute` returns null for an open status read after `won`, `lost`, `warning_closed`
    or `prevented` (two deliveries crossing), and nothing else happens.
  - The webhook's events are listed in `.env.example` and held to the code (`WEBHOOK_EVENTS`):
    an endpoint without the dispute events would never hold a payout, silently.
- **Co-ownership (2026-11-13, #53–#56).** `listing_owners` holds every owner of a listing, the
  primary too, with a share in basis points; the listing's `owner_id` stays the primary, so what
  needs "the" owner (status emails, the listing cap) is unchanged.
  - **Every ownership check goes through `listing_owners`** (`owned`, `ownedListing`, copies, the
    dashboard); only removing owners, shares and deleting ask for the primary (403 `PRIMARY_ONLY`).
    Changes to a listing's owners and invites take the listing's row lock first, accepting too.
  - **Payees are copied when a booking is confirmed**, not at the hold: a hold that never books has
    none and is deleted like any lapsed hold (`booking_payees` restricts deleting a booking).
  - **Each payee is paid on their own** (`transfer-${booking}-${owner}`), split by largest
    remainder; the booking's transfer is `sent` when the last payee's is, and the commission is
    entered then. The ledger keeps one transfer entry per payee (a unique key with NULLS NOT
    DISTINCT over booking, kind and owner).
  - **Bookable needs someone paid**: an owner with a share, and every such owner active. A listing
    with no owners (the demo's) would otherwise pass a "nobody unpaid" check.
  - **Booking emails go to every owner**, each under the per-driver cap; the outbox's dedupe key
    names the owner (`booking:<id>:<event>:owner:<user>`), or the second owner's would be dropped.
  - **An invite's link is made by the worker as it sends** (no live link waits in the outbox), its
    token after `#` so no server or log sees it, only its hash kept. Each try makes a new token, so
    Resend gets a new idempotency key for it (`<outbox id>:<hash prefix>`): one key with a changed
    body would be refused, and the email that did go would carry a dead link. Accepting needs the
    account's verified address to be the one invited.
  - **The invite page keeps the token for the tab** (`sessionStorage`) and takes it out of the
    address: signing in on the way loses the `#`.

## Conventions

- **Data:** UUID PKs, `timestamptz` (UTC instants), snake_case SQL, money as integer minor
  units + currency code, never floats. Enforced by
  `packages/database/src/schema/conventions.test.ts` for every table.
- **Migrations:** edit `packages/database/src/schema`, run `pnpm db:generate`, review the
  SQL, commit it. Never edit an applied migration. CHECK constraints for enums are built
  from the same constants the app uses (`SUPPORTED_LOCALES`, `USER_ROLES`).
- **API:** every route needs a session unless `@Public()`. `@Roles('admin')` adds MFA.
  Ownership checks belong in services, never trust client-supplied owner/role IDs.
  Business logic in services, not controllers.
- **Web:** all user-visible text comes from `apps/web/messages/*.json` (lint rule
  `i18next/no-literal-string`). Use `@/i18n/navigation` (`Link`, `useRouter`, `redirect`),
  never `next/link` / `next/navigation` directly. Format dates/numbers/currency with
  next-intl's formatter (zone `Europe/Athens`), never `toLocaleString` without a locale.
- **Accessibility:** labelled inputs via `FormField` (hint + error wired to
  `aria-describedby`), inline links underlined, one `h1` per page, `<main id="main-content">`
  comes from the layout (pages render content only). Forms keep the submit button focusable
  while submitting (`aria-disabled` + ignore repeats, never `disabled`) and announce failed
  submits with `useInvalidSubmitStatus`. `RouteFocus` moves focus to main after client-side
  navigation.
- **Colour:** use the theme tokens (`bg-primary`, `text-muted-foreground`, `bg-status-limited`
  with `text-status-limited-foreground`, …), not raw palette classes, so both themes work.
  Status colours are fills with a paired foreground and never the only signal (add an icon
  or text). Every token pair is contrast-tested in `packages/ui/src/styles/tokens.test.ts`;
  add pairs there when a component combines tokens in a new way.
- **Adding a shadcn component:** from `apps/web`, `pnpm dlx shadcn@<exact version> add <name>`
  (it writes into `packages/ui`). Then: dark values the CLI writes into a `.dark {}` block
  belong in `@utility theme-dark-tokens` in `globals.css` (the token test fails if a light
  token has no dark counterpart), add contrast pairs, run Prettier/ESLint, and check the JS
  budget for anything client-side. Built-in English text (Dialog/Sheet "Close", Pagination
  "Previous") fails `i18next/no-literal-string`, which also covers `packages/ui`: turn it
  into a required prop the app fills from its catalogs. Watch for `line-clamp-*` (e.g.
  `AlertTitle`) truncating longer Greek text, and for overlays that need lazy loading (see
  `theme-toggle.tsx`) to stay within the JS budget.
- **Field errors:** never pass `errors` to `FieldError`. Zod messages here are
  `VALIDATION_MESSAGES` keys, so shadcn's documented `errors={[fieldState.error]}` would show
  raw keys. Use `FormField` (translates via `useValidationMessage()` and passes children).
- **Tests:** unit tests sit next to the code (`*.test.ts[x]`), integration tests needing
  Postgres in `apps/api/test/*.integration.test.ts`, browser smoke tests in
  `tests/smoke/specs/<feature>.smoke.ts`.

## Gotchas and environment quirks

- **Next keeps a page's client components when only the query changes** (the page segment's key
  ignores search params). A notice whose `FocusHeading` took the focus once keeps its instance when
  `?cancelled=A` becomes `?cancelled=B`: its effect doesn't run again, and the new text is neither
  focused nor read. Key such notices by what they announce. `renderWithProviders` passes its
  providers as a wrapper, so `rerender` reuses components the same way and a test can catch it
  (2026-11-10).
- **Axe right after a client navigation can find no `<title>`:** Next swaps it after the content
  has rendered, so a check that waits only for the content races it ("document-title", 1 run in 3
  on the owner's pager). Wait for `toHaveTitle` before `expectAccessible` after a click that
  navigates without a page load (2026-11-10).
- **Postgres refuses JavaScript's ISO dates past 9999** (`+010000-01-01T…Z`: "time zone
  displacement out of range"), Drizzle's own comparisons included. Anything turning a user's number
  into a date for SQL caps it (`parseBookingsCursor`), or a made-up value is a 500 (2026-11-10, the
  same class as the year-9999 loop in 1.11).

- **The web app's tests and typecheck read `@parkfairy/contracts` from its `dist`.** After changing
  the contracts, run `pnpm --filter @parkfairy/contracts build` (the same for database and
  api-client), or web tests check against the old values (2026-11-03: a raised period cap looked
  refused).
- **Owner text inside a sentence goes through `t.rich`** with a tag around it
  (`“<listing>{name}</listing>”`), so it can carry its own `lang`. `catalogs.test.ts` checks both
  catalogs use the same tags and formats such messages with `t.rich` (2026-11-03, the first ones).
- **A race test needs several pairs at once.** Locally, two requests in a `Promise.all` rarely
  interleave: the closures race test passed with the row lock removed until it ran three listings'
  pairs per round (2026-11-03).
- **Routes with their own `@Throttle` meet it in integration tests,** where each test user is one
  visitor: copying allows 10 a minute, so its tests use an owner each. Each route keeps its own
  count (the throttler keys by handler): the two copies allow 10 a minute each, not 10 between them.
- **Python fed by a bash heredoc on this machine mangles non-ASCII** such as ’ (Windows code page),
  so a replacement silently fails to match or writes mojibake. Put such scripts in a file written
  with the editor tool, or edit directly (2026-11-03).
- **Returning a `Buffer` from a Nest route sends JSON** (`{"type":"Buffer","data":[…]}`), with a 200
  and no error. Use `StreamableFile`. Only comparing the bytes in a test caught it.
- **`sharp()` throws at construction on an empty buffer,** before any `await`. Build it inside the
  `try`.
- **API tests need an `Origin` on writes** (`OriginGuard`), and a `X-Forwarded-For` per user: every
  test client is otherwise one visitor and meets the rate limits.
- **Photo tests need different pictures.** Files are named by content, so a repeated colour in a
  test image shares a file between listings, and "the file is gone" fails now and then.
- **Radix checkboxes and radios need `ResizeObserver`,** which jsdom lacks; `testing/setup.ts` stubs it.
- **`public/vendor/` is generated** and ignored by git and ESLint. A fresh clone gets it from the
  `dev` and `build` scripts.
- **Ports:** compose maps Postgres → 5434 and Redis → 6380 because this dev machine already
  runs another project's Postgres on 5432 and a Redis service on 6379. Don't stop those.
- **Docker restarts:** containers use `restart: unless-stopped`; if tests fail with
  `ECONNREFUSED`, run `pnpm db:up`.
- **No SWC on this machine:** `@swc/core` 1.16 refuses to load its native binary when `C:\`
  grants Authenticated Users modify rights (a common Windows default). Consequences:
  Nest tests use Vite/Oxc decorator metadata (`apps/api/vitest.config.ts`), and the web app
  does **not** use `next-intl/plugin` (it eagerly imports @swc/core); `next.config.ts` sets
  the `next-intl/config` Turbopack alias itself.
- **Root `.env` in Next.js:** `@next/env` caches its first load, and Next forwards Node flags
  into `NODE_OPTIONS` where `--env-file` is rejected. `next.config.ts` therefore calls
  `process.loadEnvFile` (existing env vars win).
- **404s:** the root layout lives under `[locale]`, so unmatched URLs are rendered by
  `app/global-not-found.tsx` (`experimental.globalNotFound`). A `notFound()` thrown _inside_
  a page still returns 404 but its HTML is a shell the client fills in (Next.js limitation
  with a dynamic root layout); crawlers get 404 + `noindex`.
- **Better Auth does not validate enum `additionalFields`.** `locale: "xx"` reached the DB.
  Validation now happens in `databaseHooks` (`withSupportedLocale`). Do the same for any
  new enum-like user field.
- **Better Auth rate limits** sign-in/sign-up (and every `/two-factor/*` path) at 3
  requests / 10 s per IP and path, and reset and confirmation requests at 3 / 60 s. Smoke specs
  that sign in use `test.use(ownVisitor)`: each test sends its own `X-Forwarded-For`, which the
  local web app trusts as a single value (`TRUSTED_PROXIES=none`). That models separate
  visitors and leaves the limits untouched. One test still has only 3 sign-ins in 10 s.
  Counters live in Redis when `REDIS_URL` is set (see the rate-limits decision).
- **Better Auth enumeration protection needs `customSyntheticUser`.** With verification on,
  sign-up with a taken address answers with a fake user, but it lacks additional and plugin
  fields (`role`, `locale`, `twoFactorEnabled`) unless told, and the shape then gives the
  account away. A new user field must be added there too; the integration test compares keys.
- **A two-factor sign-in clears the session cookie with an empty `session_token=`.** Checking
  that a response "set no session" must look for a value, not the cookie name.
- **`next dev` keeps the Better Auth instance across hot reloads** (`globalForAuth`), so changes
  to its options need a server restart.
- **Running the smoke suite beside `pnpm dev`:** `pnpm test:smoke` reuses servers on 3000/4000/
  4100, which would test dev builds. Build web with `API_URL=http://localhost:4200` (Next bakes
  rewrites into the build), start the built apps on other ports with `BETTER_AUTH_URL`,
  `TRUSTED_ORIGINS`, `API_PORT` and `WORKER_HEALTH_PORT` set, then point the suite at them with
  `SMOKE_WEB_URL`, `SMOKE_API_URL`, `SMOKE_WORKER_URL`, `SMOKE_DEMO_DATA=true` and
  `EMAIL_OUTBOX_DIR`. Rebuild web afterwards.
- **Everything local arrives from 127.0.0.1,** so the smoke suite would share one client's
  limits (120/min per route on the API) and a re-run would meet the last run's counters. Each
  worker therefore sends its own `X-Forwarded-For` (`VISITOR_HEADERS`).
- **The rate-limit stores use a rolling window that only ends after a quiet `window`:** every
  allowed hit moves it forward. Right for "5 an hour for one address". Wrong for a site-wide
  budget, which fills under steady traffic and stays shut: put the clock hour in the key.
- **API integration tests run with `NODE_ENV=test`, where Better Auth skips origin checks and
  rate limits.** Off-site redirects, CSRF and limits on auth routes can only be tested in the
  smoke suite (`security.smoke.ts`).
- **A failed `register()` in `instrumentation.ts` does not stop Next:** it logs and serves on.
  `requireServerEnv` exits the process itself. `process.env` already holds the root `.env` by
  then, because `next.config.ts` loads it. Don't import `server-only` from what `register()`
  loads.
- **`router.refresh()` puts the server's `<title>` back,** overwriting `document.title`. A state
  that outlives a refresh needs its own URL (`/reset-password?done=1`).
- **Zod's JIT probe runs when a schema is built**, not when it parses: `z.config({ jitless:
true })` (`lib/zod-jitless.ts`) must be the first import of every client component that
  uses zod, ahead of `@parkfairy/contracts`, or the CSP reports `script-src eval`.
- **`vi.resetModules()` does not reset `vi.mock` factories**: the mocked module keeps its
  first instance while a direct import of the mock file gets a new one. Take helpers from the
  mocked path (`await import('@/i18n/navigation')`), as `route-focus.test.tsx` does.
- **Client components get only their subtree's catalog namespaces** (`ClientMessages`). The
  lists live in `i18n/client-namespaces.ts`, and component tests render with the same list
  (`rendererFor(CLIENT_NAMESPACES.x)`), so a missing namespace fails a test instead of
  showing raw keys.
- **Better Auth client IP** comes from `x-forwarded-for` and is trusted only as a single IP
  unless `advanced.ipAddress.trustedProxies` is set (`TRUSTED_PROXIES` env). Configure it
  for the real proxy chain before launch, otherwise rate limiting can be bypassed or disabled.
- **Vitest runs a function returned from `beforeEach` as a cleanup hook.** So
  `beforeEach(() => mock.mockReset())` calls the mock after every test (and hangs if it
  returns a pending promise). Use braces.
- **ioredis with `enableOfflineQueue: false`** fails every command until connected, so the
  first requests after start-up skipped rate limiting. Use the offline queue with a short
  `commandTimeout` instead.
- **Zod JIT vs CSP:** Zod 4 probes `new Function`; the browser blocks it and reports a CSP
  violation. `lib/zod-jitless.ts` sets `z.config({ jitless: true })`; see the import-order
  note above. A page with no forms has nothing to import it first, so it must load no zod at all,
  and that takes checking the whole graph: on 2026-11-03 the owner dashboard reached the contracts
  through `use-validation-message` → `validation-args`, for four numbers. Those limits now live in
  the zod-free `validation.ts`; `dashboard-bundle.test.ts` makes importing zod there fail.
- **`trackCspViolations` follows the whole test** since 2026-11-03. It kept its list in the window,
  so each navigation threw earlier violations away and it only ever checked the last page. That is
  how the dashboard's violation stayed hidden. To find what called `eval`, wrap `window.Function`
  in a `Proxy` from an init script, report `new Error().stack` with `Error.stackTraceLimit` raised,
  and read those positions in `.next/static/chunks`.
- **`testing-library` joins inline text with no space,** so a step link reads "LocationDone" in
  tests and "Location Done" in a browser. Match `/^Location\s*Done$/`.
- **Next 16 dev writes `apps/web/AGENTS.md`** pointing agents at `node_modules/next/dist/docs`.
  Keep it committed (it is re-created otherwise). Those docs are the authority for Next 16
  APIs, which differ from older training data (`proxy.ts` replaces `middleware.ts`).
- **Known advisory (2026-10-28):** `pnpm audit` reports a _moderate_ esbuild dev-server issue
  (GHSA-67mh-4wv8-2f99) via drizzle-kit's deprecated `@esbuild-kit` loader. Dev-time only, and
  we never run esbuild's dev server, so it's not exploitable here. CI fails on high/critical only.
- **picomatch ReDoS ignored in audit (2026-11-17):** GHSA-fc5q-39xc-vjpf (high, `<=4.0.7`) has
  **no patched release** (4.0.7 is the latest), so CI's `pnpm audit --prod --audit-level high`
  failed with nothing to upgrade. It is listed in `pnpm.auditConfig.ignoreGhsas` in the root
  package.json. Not exploitable here: picomatch only arrives through dev tooling (vitest via
  better-auth, eslint-config-next's fast-glob) and never sees attacker-supplied globs. **Remove
  the ignore once a patched picomatch ships** (`npm view picomatch version` past 4.0.7).
- **TypeScript is pinned to 6.0.x:** typescript-eslint and @nestjs/swagger don't support
  TS 7 yet. **ESLint is pinned to 9.x:** eslint-config-next pulls eslint-plugin-import,
  which doesn't support ESLint 10.
- **Playwright MCP (2026-10-28):** `.mcp.json` runs `@playwright/mcp` (an exact-pinned root
  devDependency) with `node node_modules/@playwright/mcp/cli.js`, not `npx`. On native
  Windows, `npx` needs a `cmd /c` wrapper, and that wrapper breaks the config on macOS and
  Linux. The lockfile also pins the version, so nothing is fetched at launch. The browser is
  isolated (fresh profile each session) and limited to the local origins with
  `--allowed-origins`. That stops stray navigation to real sites, but it is not a security
  boundary and it doesn't apply to redirects. The app's CSP allows only `'self'`, so adding
  an external origin there also means updating that list. `--no-webmcp` stops pages, which
  during XSS testing can include injected scripts, from registering tools with the agent.
  When a Playwright MCP tool takes a `filename`, put the file under `.playwright-mcp/`.
  Explicit filenames resolve against the repo root, which git does not ignore, so a network
  dump of the sign-in request saved there would put credentials in reach of `git add`.
  `browser_run_code_unsafe` is in the core tool set and can't be turned off from
  `.mcp.json`. It runs code in the server's Node process, past the origin and file limits.
  We chose to keep it but approve each call by hand. Never allow-list it.
- **2026-11-22 · `tests/smoke` lists `playwright-core` itself, at `@playwright/test`'s version.**
  Every `@playwright/mcp` release depends on a Playwright _alpha_, which pnpm hoists to the root.
  `@axe-core/playwright` only peers on `playwright-core`, so without a copy of its own it took the
  alpha and `AxeBuilder({ page })` stopped typechecking (two `Page` types). Bump it with
  `@playwright/test`.
- **2026-11-22 · `@types/node` follows the Node runtime major (24), not the newest.** Dependabot ignores
  its majors (`.github/dependabot.yml`); raise it together with `.nvmrc` and `engines`.
- **2026-11-22 · Next refuses to build a version with a known advisory** (`SecurityFatalError` at
  `next build`). 16.4.3 hit it after 16.4.5 fixed seven advisories. Old commits stop building once
  an advisory lands, so you can't build an old commit for a baseline. Keep Next current.
- **2026-11-22 · Staff lists don't prefetch their rows, pages or long filters.** Every visible
  `<Link>` costs a prefetch (two requests: route tree, then segment; two `_rsc` keys), even without
  a `loading.tsx`. A full 25-row queue made `/en/listings` 47 first-visit requests against the 40
  budget, and the audit log's per-action filters 37. Only full queues show it: a fresh database (CI)
  passed, while a dev database that piled up from smoke runs failed. So row, paging and audit-filter
  links have `prefetch={false}` (26 and 22 requests now). The header nav and the four fixed status
  filters keep it. `admin-app.smoke.ts` measures each list in a 4000 px tall window, because Next
  prefetches only links in view and 720 px hides most of a full page. It allows only the sections
  and `status=` filters among the prefetches, and requires at least one, which holds whatever the
  data. A new staff list does the same.
- **2026-11-22 · A link into an audited page is never prefetched.** Opening `/users/:id` writes
  `user.viewed`. Today a prefetch can't render it: no PPR, no `loading.tsx`, so Next sends router
  state only (`walk-tree-with-flight-router-state.js`). But `cacheComponents`/PPR, `prefetch={true}`,
  `router.prefetch` or `dynamicOnHover` would render it and write a view nobody made. Such links say
  `prefetch={false}` explicitly.

- **A Better Auth after hook can't change a status by throwing.** The error replaces the body,
  but `dispatch` passes the original `status` on, so a rewritten 403 stays a 403 with the new
  body. Return a `Response` instead, only when `ctx.request` exists: a server-side `auth.api`
  call would otherwise resolve with that Response where it expects the error.
- **`getByLabel('Password')` also matches the "Show password" button** in Playwright (it matches
  substrings and `aria-label`). Use `{ exact: true }`. Testing Library's string match is exact.
- **Reset requests can't reach `VISITOR_SHARE` in the smoke suite:** Better Auth refuses the
  fourth request a minute first. The share is covered by unit tests only.
- **`shadcn add` (4.23.0) needs care here.** It stops to ask about overwriting `button.tsx` (never
  yes: our fixes are in it), so whatever comes after is not written; it adds shadcn's `cn` package
  to `apps/web`, and files import `cn` from it instead of `@parkfairy/ui/lib/utils`. Calendar and
  toggle-group were taken from `shadcn view <name>` instead, imports rewritten, with dependencies
  pinned in `packages/ui`.
- **`outline-none` also sets Tailwind's outline-style variable,** so `outline-2` on top of it draws
  nothing. Add `outline-solid`; shadcn's base classes all have `outline-none`.
- **react-day-picker:** it sets `lang="en-US"` and English labels unless given `lang` and `labels`,
  and dropping `labelDayButton` loses ", selected", which only the cell's `aria-selected` then
  carries. Its `TZDate` reads the real clock whatever `vi.useFakeTimers` says, and a date that is
  today gets another name, so tests use far-future dates. The registry's inline `components`
  remount the whole calendar on every parent render; they are module constants here. Its month
  caption is a `role="status"` of its own, so tests look for ours inside the form.
- **`document.hasFocus()` is false in jsdom.** Mock it where code depends on it.
- **Axe right after `emulateMedia` can catch a colour mid-transition:** a toggle fades its text
  while its fill changes at once. Await `document.getAnimations()` first.
- **shadcn focus ring is `ring-ring/50`.** At half opacity only a very dark ring reaches 3:1
  on white, hence the navy `--ring` in the light theme. Field borders (`--input`) are slate-500
  for the same reason (shadcn's default is ~1.2:1). The token test guards both.
- **Radix menus: use `modal={false}`.** A modal DropdownMenu sets `aria-hidden` on the page
  while its links stay focusable (axe `aria-hidden-focus`). jsdom axe does not catch this;
  only the smoke suite does. In Playwright, assert the focused item after an arrow key before
  pressing Enter: Radix moves focus asynchronously. Menus don't wrap at the ends (`loop` off).
- **Out-of-gamut colours.** Tailwind's saturated colours (red-600, blue-700, …) lie just
  outside sRGB; Chrome draws the `lab()` value and the build adds its own hex fallback, so
  contrast differs slightly from a plain conversion. red-600 at 90% (the destructive Alert)
  computed 4.52:1 yet failed axe; light `--destructive` is red-700 now. The token test adds
  a 0.15 margin to any pair with an out-of-gamut colour.
- **user-event and swapped elements.** `user.click(el)` keeps dispatching to `el` even after
  React replaces it mid-click (browsers target what is under the pointer). Test lazy-swap
  paths with synchronous `fireEvent` for the early press.
- **drizzle-kit quotes custom column types** with parentheses: it generated
  `"location" "geography(Point,4326)"`, which Postgres reads as a type name. Unquote it in the
  generated SQL before the migration is applied anywhere (done in 0003).
- **Zod 4 object refinements run even after a field failed** its own check (e.g. a bad
  `z.iso.datetime()`), so `superRefine` must guard against unparsable values (NaN dates).
- **Greek times are 12-hour by default** in CLDR/Intl (`9:00 π.μ.`). Decision (2026-10-29):
  Greek uses the 24-hour clock everywhere (`i18n/formats.ts`: `h23`, and `h24` for a
  closing time of midnight, "24:00"), as Greek timetables and shop hours do.
- **`role={undefined}` does not cross the server→client boundary.** Passing it from a server
  component to a `'use client'` component (shadcn Field, FieldError) is dropped, and the
  defaults come back (`role="group"`, `role="alert"`). jsdom tests never see this. Use the
  client wrappers in `components/plain-field.tsx`.
- **React `cache()` compares arguments by identity:** pass primitives (slug, start, end),
  not objects, or `generateMetadata` and the page make two API calls.
- **The generated API client ignores Next's `fetch` options** (`next: { revalidate }` is
  dropped on the `Request`); cache with `unstable_cache` instead.
- **Playwright `getByLabel` misses names built from several `aria-labelledby` ids**
  ("From Date"); use `getByRole(..., { name })`.
- **Next 16 error boundaries get `retry()`** (re-fetches), not just `reset()`.
- **Docker Desktop on this machine stops now and then** (the engine pipe disappears). If
  tests fail at start-up or `docker ps` cannot connect, start Docker Desktop and run
  `pnpm db:up`.
- **Search URLs carry Athens wall-clock fields** (`startDate`, `startTime`, `endDate`,
  `endTime`), converted with `zonedTimeToUtc` (DST-safe: gap times move forward, repeated times
  take the earlier instant). Athens offsets are whole hours, so half-hour alignment can be
  checked on UTC instants.
- **Stopping a backgrounded `next start` on Windows** leaves the node process listening on
  :3000 (the smoke suite then reuses that stale build). Kill it by port before re-running.
- **Each integration suite needs a map point of its own** (2026-11-08). The owner suite leaves live
  listings at Heraklion run after run (48 by then), and once more than search's 50 results sat on
  the catalogue suite's point, its own listings fell off the end. Catalogue: Rethymno; bookings:
  Agios Nikolaos; search batches: Chania; owner: Heraklion.
- **Supertest closes its ephemeral server after each request** (2026-11-08): requests built ahead in
  an array fail with "Cannot read properties of null (reading 'address')". Build each as it runs
  (`() => api(...)`).
- **Testing Library's `rerender` drops `renderWithProviders`' providers** (they wrap the element,
  not the `wrapper` option): "context from NextIntlClientProvider was not found". Change props from
  a stateful harness instead.
- **Zod 4 runs `.refine` after a failed `.min`**, so an empty field reported "required" and "invalid"
  together. `.min(1, { message, abort: true })` stops there (2026-11-08).
- **The React lint calls `Date.now()` impure during render**, server components included;
  `new Date().getTime()` reads the same clock and passes. Read it once per render.
- **`vi.mock` of a source file that another module imports lazily didn't take** (2026-11-09): with
  `React.lazy` or `next/dynamic` around `import('./results-map')`, the real module loaded even though
  the mock's factory ran. Mock the library underneath instead (`mapbox-gl/dist/mapbox-gl-csp.js`), as
  `results-map-toggle.test.tsx` does.
- **The owner integration suite suspends earlier runs' live listings at its point** (2026-11-10): they
  pile up in the test database run after run, and past search's 50 results this run's own fell off
  the end at random (their slugs carry a random tag), failing four search tests in a full run only.
- **The test `getPathname` returns the path `Link` renders** (`test/navigation-mock.tsx`, 2026-11-09):
  it used to return undefined, so plain `<a href={getPathname(…)}>` links had no href in tests.
- **A bash heredoc with nested quotes can break the shell** ("unexpected EOF while looking for
  matching"), besides mangling non-ASCII: put such scripts in a file.
- **Vercel's agent skills are vendored** (2026-11-13): `vercel-react-best-practices`,
  `vercel-composition-patterns`, `web-design-guidelines`, `next-dev-loop` and `turborepo` in
  `.claude/skills/`, copied by `npx skills add … -a claude-code --copy`, hashed in
  `skills-lock.json`, kept out of Prettier (reformatting them breaks the hashes). Update with
  `npx skills update -p`. `web-design-guidelines` fetches its rules from Vercel's GitHub each run;
  `next-dev-loop` needs the `agent-browser` CLI (not installed; the Playwright MCP does the same
  job here). Left out: deploying to Vercel (hosting isn't decided), Cache Components (every page
  renders per request for the CSP nonce), the AI SDK, Workflow, Sandbox.
- **A CHECK passes when it comes out null** (2026-11-13): `transfer_minor > 0` on a null column is
  null, and Postgres accepts the row. State `is not null` in every CHECK that means it.
- **`ledger_entries` restricts deleting a booking**: test clean-ups delete a suite's ledger rows
  first, and the stale-hold sweep skips any booking with one (one would fail the whole batch).
- **Drizzle's `$onUpdate` sets `updated_at` on every `.update()`**: a write that mustn't move it
  (the money backoff) goes through `db.execute` instead.
- **Migrations once there is real data** (2026-11-13, the co-ownership performance review):
  Drizzle runs every pending migration in one transaction, so a lock taken early is held until the
  end. 0025 takes ACCESS EXCLUSIVE on `bookings`, then backfills, builds indexes and validates
  CHECKs under it: nothing today (no staging or production yet), 30–90 s of no bookings at a
  million rows. After launch: add CHECKs and FKs `NOT VALID` and `VALIDATE CONSTRAINT` in a later
  migration; bulk-insert before building indexes and FKs; run large backfills as batched jobs
  outside the migration; set `lock_timeout`.
- **A locking read doesn't see what changed in the tables it joins** (2026-11-15, the second
  security review): under READ COMMITTED, `select … join listing_owners … for share of listing`
  takes its snapshot before it waits for the lock, and after the wait rechecks only the locked
  rows. An owner removed by the transaction it waited for still joins, so their cancel went
  through (the test proves it: 204 with the old query). Lock first, then read what depends on it
  in a second statement (`cancelForOwner`, `lockOwnedTargets`, `edit()` already did). The test
  holds the lock, waits for the request in `pg_stat_activity` (`wait_event_type = 'Lock'`), then
  changes the row and commits: no sleeps.
- **`useFocusAfterRender({ onlyIfLost: true })`** moves the focus only if it was let go (on
  `body` or `#main-content`), for answers that can take a while: someone who tabbed on meanwhile
  stays put. The default still moves it, as the owner steps need (their button stays focused).
- **Supertest can't hold several requests built before any is sent** (2026-11-13): "Cannot read
  properties of null (reading 'address')". Build each where it is awaited.
- **Agent reviews can stop on the account's usage limit** (2026-11-12): a review agent cut off
  part way is resumed with a message, not started again.

## Performance baselines

- 2026-10-28: first-visit JS (compressed) `/en` 218 KiB, `/en/sign-in` 233 KiB. Budget in
  `tests/smoke/specs/performance.smoke.ts` is 250 KiB; raise only with a reason here.
- 2026-10-29: `/en` 219 KiB, `/en/sign-in` 236 KiB; phone CLS 0 (`performance.smoke.ts`).
  The shadcn theme menu costs ~28 KiB gzip (Radix menu + floating-ui + focus scope +
  dismissable layer + remove-scroll), so it is **loaded on intent**: a stand-in button is
  rendered, hover/focus/tap imports `theme-menu.tsx`, and an early press is replayed through
  Radix's own trigger handlers. Eagerly it measured 248 / 264 KiB. Do the same for other
  rarely used overlays in the layout; overlays a page needs at once belong to that page's
  chunk, not the root layout.
- 2026-10-29 (public catalogue, after review fixes): `/en` 212 KiB, `/en/search` 212 KiB,
  listing page 210 KiB, `/en/sign-in` 239 KiB (auth forms need Better Auth); phone CLS 0 on
  all four.
- 2026-10-29 (second review round): `/en` 169 KiB, `/en/search` 169 KiB, listing 167 KiB,
  `/en/sign-in` 228 KiB. The root layout had been shipping zod + every contract schema
  (34 KiB, via the contracts barrel in `i18n/routing.ts`) and React Query + the API client
  (9 KiB) to every page. Now: `@parkfairy/contracts/locales` is a zod-free subpath, the
  contracts package is `sideEffects: false`, and the query provider wraps only the account
  page. Keep client components on the catalogue free of `@parkfairy/contracts` (barrel) and
  `lib/search.ts` imports. API catalogue reads: search and listing medians ~35 ms locally
  (budget 300 ms in `performance.smoke.ts`).
- 2026-10-30: `/en/account` 196 KiB (two-factor steps load on intent; ~247 KiB if eager),
  CLS 0 on a phone while the API identity loads (its layout renders before the data).
- 2026-10-30 (account emails): every auth page ~228 KiB (measured before the last edits; the
  smoke budget of 250 KiB passes on the final build). `lib/auth.ts` is in every page's server
  bundle, so the email code and both catalogs added 4–5% eager server JS (no cold-start change
  measured).
- 2026-10-31 (decisions follow-ups, measured before the review fixes; the budget passes on the
  final build): `/en` 169 KiB, auth pages 228–229 KiB (`/en/sign-up` largest), `/en/account` 195
  KiB, 248.5 KiB once the two-factor steps load on intent, so they must stay lazy. The answer
  floors pin no database connection: reset held 200 requests a second without errors. Each
  held request is a socket and a timer, which only costs money on per-invocation hosting.
  CLS on a direct `?sent=1` load was 0.014–0.023 before `SentPlaceholder` reserved the height
  (budget 0.01). Since 2026-10-31 `performance.smoke.ts` holds all three pages to that budget, in
  both languages.
- 2026-10-31 (date and time picker, from the build manifests before the review fixes; the budget
  passes on the final build): `/en` and `/en/search` 170.4 KiB, 224 KiB once the picker loads.
- 2026-11-03 (owner onboarding): `/en/owner`, its profile and tax pages and the location step are
  held to the 250 KiB budget in `performance.smoke.ts`. The location step must request nothing from
  Mapbox on a first visit, because the map loads on intent.
- 2026-11-03 (closures, estimated from the build by the performance review): the closures page
  about 227 KiB (zod 31 KiB of it), a listing step about 237 KiB (13 KiB under the budget), the
  public listing page unchanged at 167 KiB: its closures table renders on the server only.
- 2026-11-04 (weekly hours copy, the same method): a listing step about 238.5 KiB, the closures
  page about 227.6 KiB, `/en/owner` 175 KiB. The shared copy section added about 1.5 KiB.
- 2026-11-09 (address search and the results map, from the build manifests by the performance
  review): `/en` 173.3 KiB, `/en/search` 174.0 KiB, the owner listing step 234.2 KiB (the tightest,
  16 KiB under the budget), auth pages 222–224 KiB. That was before the API client moved out of the
  address field's first load (about 4 KiB less on `/en` and `/en/search`). The suggestion list loads
  on focus (about 6 KiB, plus 18 KiB shared with the date picker); the map's own chunk, its CSS and
  the 481 KiB library on hover or press, the worker (268 KiB) after.
- 2026-11-08 (booking, `performance.smoke.ts` on production builds): the public listing page 185
  KiB at first, signed in with the picker or not, because the server page imported it; 169 KiB once
  it loaded through `BookSpacePicker`, 185 KiB where it shows. A booking's page 210 KiB with zod for
  the plate, 176 KiB with `contracts/plates`. `/en/bookings` 167 KiB, `/en/search` 172 KiB.
- 2026-11-15 (co-ownership, `performance.smoke.ts` on production builds): a listing's owners page
  225 KiB (zod, React Hook Form and its resolver for the shares and the invite: the closest of the
  owner pages to the 250 KiB budget), the invite page 188 KiB signed in or out, 16–17 requests.
- **Smoke tests that hold sign up a driver of their own** (`ownDriver`), never the shared account:
  one hold per driver, and the suite runs in parallel. Inside `test.use({ storageState })`, a context
  from `browser.newContext()` starts signed in too, so `ownDriver` passes an empty `storageState`;
  without it the sign-up form never showed and the test timed out (2026-11-08).

## Translation notes

- Greek copy was written by the developer tooling, not a native translator. Have a native
  speaker review `apps/web/messages/el.json` before launch (tracked in progress.md).
- **2026-10-31 · Wording settled by the product owner.** New copy follows these: `Παροχές` for
  listing features; `άφιξη`/`αναχώρηση` for the start and end of a stay; `Εμφάνιση` for the theme
  menu and `Προεπιλογή` for its system option; `Επιβεβαίωση` for an address (two-factor keeps
  `Επαλήθευση`); `Επαναφορά κωδικού πρόσβασης` for titles and buttons alike; "Αν υπάρχει
  λογαριασμός…, θα λάβετε σύνδεσμο"; `Ζητήθηκε επαναφορά…` in the reset email. Kept as they were:
  `Ανοιχτά`, `online κράτηση`, the area names, `στη διεύθυνση {email}`, "Ακολουθήστε τον
  σύνδεσμο", `Αποστολή ξανά`, `στάλθηκε`, `πια`, `περιηγητή`, `Πίσω στη σύνδεση`.
- **2026-10-31 · Second round of wording.** The sign-in error ends `που λάβατε`; the
  existing-account email opens `Έγινε προσπάθεια…`; the page where a new password is typed has
  the tab title `Νέος κωδικός πρόσβασης`, while its heading stays Επαναφορά. Deliberately kept,
  so don't "fix" them: `σας στείλαμε` in `VerifyEmail.sentBody`, neuter `Ανοιχτόχρωμο` and
  `Σκουρόχρωμο`, `Εμφάνιση κωδικού πρόσβασης`, the verb "να ορίσετε" inside sentences, `πλέον` in
  `ResetPassword.doneBody`, `Αποθήκευση νέου κωδικού πρόσβασης` in `ResetPassword.submit` (decided
  2026-11-01: it says what the press does and leads into `Αποθήκευση…`), and the `Από`/`Έως`
  labels. English errors say arrival and departure
  and the reset email is impersonal, but "Choose a new password", "we’ve sent it a link" and the
  existing-account "Someone tried…" stay.
- **2026-11-04 · The copy status lines name their subject,** "Το ωράριο αντιγράφηκε…" (the week,
  singular) and "Οι ημερομηνίες αντιγράφηκαν…" (the dates, plural). The difference in number is
  deliberate: don't make them agree. They sit in one shared component and are read alone.
- Language names are always shown in their own language (`LOCALE_ENDONYMS`).
- **2026-11-08 · A stay is «στάθμευση» in Greek, not «παραμονή»** (which reads as a hotel stay), as
  the catalogue already had it (`Listing.yourStay`, `spaceTotal`). The booking copy follows; a native
  speaker may still prefer otherwise (progress.md).
- **2026-11-15 · Two Playwright runs at once fail each other.** Both write `tests/smoke/test-results`,
  and the loser's trace files vanish mid-run (`ENOENT … .playwright-artifacts`) as the context
  closes, which looks like a failure of the test. Run the suite once at a time, from the repo root.

Our readings for 5.1, the owner's calendar and earnings (2026-11-15), not asked; change any that are wrong:

- **The calendar is an agenda, not a grid**: a month at a time, a heading per day, a card per
  booking, in the listing's own time zone (`GET /owner/calendar`). A list reads the same on a phone
  and to a screen reader, and a grid would be drawn from it anyway. The month is limited to 24
  months either side of today, and a busy month is cut at 500 bookings and says so.
- **A co-owner sees no stay that ended before they joined the listing** (`listing_owners.created_at`):
  drivers' names and plates are not history for someone just invited (security review). The
  primary owner sees all of it. Phase 6's retention work should still decide how long they stay.
- **Earnings are the owner's own `booking_payees` rows**: what was sent, what is worked out and
  waiting, and a count of paid bookings not worked out yet (`coming`), with how many of those are
  held by a restricted account (#52) or a dispute (#58). No estimate is shown for a stay that
  isn't over: the part is worked out 24 hours after it (#4), so a figure before then could be
  wrong. Months go by the platform's time zone; gross, commission and VAT wait for #18.
- **The cross-listing bookings list (2026-11-16)**: `GET /owner/bookings`, `/owner/bookings`, for
  owners, co-owners and managers alike. Our readings, not asked; change any that are wrong:
  - **Three groups**: `upcoming` (confirmed and not over, soonest first, under way included),
    `past` (confirmed and over, latest first) and `cancelled` (latest first, a stay still to come
    included). A hold, an expired one or a released one is never a booking here.
  - **Days are the day a stay starts in its listing's own zone**, 24 months either side of this
    month at most (`ownerBookingsReach`: the calendar's reach), a window of a year at most. `past` and
    `cancelled` always read a window so a garage's whole history is never scanned: the last 90 days
    unless days are asked for, a year after a lone first day, a year up to a lone last day.
  - **The reach is a privacy limit, not a performance one**: drivers' names and plates stay readable
    only as far back as the calendar goes until Phase 6 sets retention. Widen it only with that.
  - **A new member reads no history** (as the calendar, #35): not a stay that ended before they
    joined, and not a booking called off before then whatever day its stay would have been
    (`least(ends_at, cancelled_at)`; a security review found the stay's planned end let a new
    manager read a driver who cancelled earlier).
  - **`cancelled_by = 'owner'` is also staff**: the list says "the listing's team or our support".
  - **Paging is keyset on (start, id) in reading order**, `after`/`before` as the per-listing page,
    with a probe for the side we came from. Ties on one instant, across listings, are broken by id
    (tested).
  - **Refused days are told on the page**, before the form, linking to the field, with the title
    "Error: …": the order of the days and a span over a year are different messages. A GET form
    reloads the whole page, so the title is what a screen reader hears.
  - **Each listing gives its own first page** (a lateral on `bookings_location_starts_id_idx`), then
    the few rows are merged and joined to drivers: a join before the limit read every booking in the
    window (3–5 s at 100 listings, past the statement timeout). The day bounds are exact instants per
    listing, not `to_char` of every row. Cancelled bookings have a partial index (0045). The list
    runs at most two queries at once (the pool is ten) and is throttled per account (60 a minute).
  - **Not done**: `upcoming` for a hundred listings is 0.25 s (the planner picks a bitmap scan; an
    ordered-scan rewrite measured 50 ms and needs checking for equivalence), a DST test at API level,
    a stay range in the booking's own zone (`StayRange` uses the app's, correct while listings are
    Athens only), and the filter lists 100 listings at most (any other is still reachable by its id).
  - **Gross, commission and VAT in earnings are still not built** and wait for #18: whether the
    10% is shown with or without VAT and who invoices it is the adviser's. Per owner the pieces are
    all in the ledger (`transfer_minor`, `commission_minor`, `share_bps`), but a co-owner's own
    commission would be a pro-rata of the booking's, with rounding.
- **2026-11-15 · `pnpm dlx shadcn add` can add an unrelated npm package.** For `table` it added a
  dependency called `cn` and imported from it. Check `git diff package.json pnpm-lock.yaml` after
  every `shadcn add`, revert them, and import `cn` from `@parkfairy/ui/lib/utils`. The registry's
  `whitespace-nowrap` on table cells made tables scroll sideways at 320px in Greek (a scroll region a
  keyboard can't reach); our `table.tsx` lets cells wrap.
- **2026-11-15 · A function can't be a plain `t.rich` value in a server component.** `{date}` with
  a function value renders as a function child and fails the page (Functions cannot be passed to
  Client Components), which unit tests with a client provider don't show. Use a tag
  (`<time>{when}</time>` with `time: (chunks) => …`) and let the smoke test catch the rest.
- **2026-11-15 · One earnings request holds a few of the API's ten pool connections**, so
  `ownerEarnings` runs its queries two at a time and skips the month and per-listing sums (and the
  waiting list) on every page after the first. A later page costs a keyset read.

Answered by the product owner on 2026-11-15, for a manager role (alongside owner and co-owner):

69. **A manager runs a listing day to day**: sees the calendar and the bookings (driver names and
    plates, as owners do, #35), cancels bookings and sets closures and special hours. Cannot edit
    the listing's details, prices, photos or spaces, invite anyone, see earnings or payouts, or open
    proofs.
70. **Only the primary owner adds or removes managers**, by the same emailed invite as co-owners; a
    manager can leave on their own.
71. **A manager needs only an account**: no owner profile, tax details, share or payouts.

Answered by the product owner on 2026-11-15, for the staff app (5.2b):

72. **The staff app speaks Greek and English**, as the public site does: both catalogs, a language
    switcher, `/el` and `/en` routes, and the same native-speaker pass.
73. **Staff turn on their second factor on the public account page**, not in the staff app. The
    staff app only signs in with the code; an admin without a second factor is told where to turn it
    on and sees no data (the API refuses them as well).

Answered by the product owner on 2026-11-15, to scope 5.2c:

74. **5.2c is built in order, all six**: accounts and removing two-factor, moderation, bookings,
    payments, overstay reports, in sub-slices (5.2c1 …), each with its own reviews.
75. **Moderation is suspending listings and accounts**, with a reason, audited, the owner or person
    told; reversible. (A suspended listing is already a status; suspending an account is new.)
76. **An overstay report is recorded and triaged only**: the owner reports it, staff see a queue and
    resolve it with a note. No automatic charge, no refund from the app; money stays manual (#11).

Our readings for managers (2026-11-15), not asked; change any that are wrong:

- **A manager is an account, not an owner**: `listing_managers (location_id, user_id)`, no owner
  profile, never a payee. Access to a listing is `runsListing(userId)` (an owner or a manager) in
  the places a manager may go: the listing's bookings and cancelling one, the calendar, the
  closures (read and save). Everything else still asks for an owner, so a manager gets the same 404
  as a stranger: the listing, its owners page, proofs, shares, invites, handover, earnings.
- **Invites carry a role** (`listing_invites.role`, `co_owner` or `manager`), one open invite per
  address and listing whichever it is, and the same email kind with its own words. Managers have
  their own limit (5, with their open invites); owners' places count co-owner invites only.
- **Accepting is by role**: a manager invite makes only a manager row (no profile) and is refused to
  someone who already owns the listing (`ALREADY_OWNER`); a co-owner invite to a manager replaces
  the manager row, one place on a listing. A manager sees no stay that ended before they were
  added, as a new co-owner doesn't (5.1).
- **The dashboard**: someone with no listing of their own sees the listings they manage above the
  owner landing; an owner sees them under their own.
- **2026-11-15 · Access checks over a person's listings read `id in (… union all …)`, never two
  `exists` joined by `or`, and never a lateral per row.** The `or` of two `exists` can't become a
  join and a lateral over `listing_owners`/`listing_managers` made the calendar read every booking of
  the platform (300 ms at 1M bookings; fixed to under 1 ms). `runsListing(userId)` is the shape to
  reuse.
- **2026-11-15 · Managers see each booking's total** (the price the driver paid, as owners do), not
  earnings; owners' cancellations, a manager's included, are throttled per account (60 a minute).
- **2026-11-15 · An owner-side cancellation records who made it** (`bookings.cancelled_by_user_id`;
  null for a driver's, and for those before this) **and the primary hears of one by a co-owner or a
  manager**, by role and never by name (`booking-cancelled-by-team`, linking to the owners page,
  where the names are). The primary's own cancellation tells no one. Asked for by the product owner
  after the security review; co-owners are included since they can cancel just the same.

Our readings for staff review, 5.2a (2026-11-15), not asked; change any that are wrong:

- **Approving publishes the listing and verifies its accountable owners** (the primary, and everyone
  paid a share) from `pending` to `verified`: the review was of their details and of the proof of the
  right to rent. Sending back leaves their verification alone. A listing's owners are told by the
  status sweep that already runs on the column (`notified_status`), as when it is changed by hand.
- **Staff decide other people's listings only**: an admin who owns, co-owns or manages a listing gets
  `OWN_LISTING` for it. A decision is made once (`NOT_IN_REVIEW` for the second), under the listing's
  row lock.
- **The review shows less than the owner's own page**: owners by name and kind, country, tax values as
  their last three characters (#67), their verification and share; no phone, address, birth date or
  email. Drafts are never shown to staff.
- **What the log keeps**: who, when, what and to what, with the ids and, for sending back, the note
  (the listing's own is cleared when the owner sends it in again). Opening a proof is a line; just
  reading a review is not. The proof's line is written after its file was read and before it is
  handed over, so a file that can't be read is not recorded as opened.
- **2026-11-15 · The log can't be tidied, in tests either.** Test lines and the accounts that wrote
  them stay for good (`audit_log` restricts its actors), so integration tests leave staff accounts
  behind and top the log up to a fixed size rather than adding to it forever. In production the
  database role the API uses must not own the table (an owner can drop the trigger): to be set up
  with the deployment (Phase 6).
- **Hardening from the 5.2a security review**: the audit triggers are `ENABLE ALWAYS` (migration
  0037), so `session_replication_role` can't skip them; approving re-reads the accountable owners'
  details under their profile locks (`OWNER_DETAILS_MISSING`), since owners can edit them while a
  listing is in review; opening a proof refuses `Sec-Fetch-Site: cross-site` (a GET that writes a
  line shouldn't run from a link on another site); notes refuse bidi and zero-width characters.
  Not yet decided, for Phase 6 with retention (#18): the log keeps staff by account (restricted) and
  a staff-typed note for good, so erasing a former staff member or what a note says needs a
  decision (pseudonymous actor, a retention period, or a warning to staff).

Our readings for the staff app, 5.2b (2026-11-15), not asked; change any that are wrong:

- **`apps/admin` is a second Next app on its own origin** (`ADMIN_URL`, :3001 here), built from the
  same Better Auth (`createAuth`, same database and secret, so the API reads its cookie) but serving
  only four endpoints: sign-in, the two second-factor checks and sign-out (`lib/auth-routes.ts`, a
  default-deny allowlist; everything else is an empty 404). Nothing there makes an account, resets a
  password or changes one. The same-origin rewrite carries `/api/v1/admin/*` only, so a script bug on
  that origin doesn't get the rest of the API. `trustDevice` on the second step is refused (400): it
  would remember the browser for 30 days and skip the second factor.
- **Cookies ignore ports.** `localhost:3000` and `:3001` share one cookie jar, so on this machine
  signing in on one signs in on the other (the smoke suite uses separate browser contexts). In
  production the app refuses to start unless `ADMIN_URL` is https and on another hostname than
  `BETTER_AUTH_URL` (`lib/server-env.ts`; keyed on the origin being loopback, not on `NODE_ENV`,
  because the smoke suite runs production builds here). Both apps use cookie name `parkfairy`, host-only.
- **The API learns the staff origin from `ADMIN_URL`, not `TRUSTED_ORIGINS`.** That list also feeds the
  public site's Better Auth, which would then take sign-up, password and two-factor changes from the
  staff origin (security review, medium). `.env`, `.env.example` and CI keep it to the public site.
- **A staff session ends a week after sign-in whatever the activity**: nothing there refreshes the
  cookie (`getSession` passes `disableRefresh`, no `SessionRefresh`). Not shortened: a staff-only rule
  in `AuthGuard` (say, admin routes need a session under 12 hours old) is open, as is `SameSite=Strict`.
- **A staff member sees three things**: the queue (status filters, oldest first, 25 a page, places in
  the URL), a listing's review (what was sent in, owners as blocks with tax numbers' last three
  characters, proof documents as downloads, which the API logs) and the audit log (filter by action).
  Approving asks twice (the question takes the focus, "Not yet" gives it back); sending back needs a
  note. A decision is final for that review: the buttons give way to a heading that takes the focus.
- **The theme follows the system**, with no toggle and no cookie (nothing to keep for staff). The
  header has a language switcher, the two screens and sign-out; the auth client loads only on press.
- **The Greek says «χώρος», never «αγγελία»** (the public catalog has no «αγγελία»), and
  «έλεγχος ταυτότητας δύο παραγόντων» for the second factor. The log shows names it doesn't know as
  written, and an action it doesn't know as "Other action", since a newer API may log more than this
  screen has words for. Nested catalog keys for the actions (`listing: { approved }`): a dot in a key
  is a path to next-intl.
- **Made staff by hand**: `update users set role = 'admin'`, after the account has a second factor
  (GETTING_STARTED.md). No screen or script does it (#13's support tools are 5.2c).
- **Pool errors are logged, not fatal** (`createDatabase`): an idle connection Postgres drops used to
  be an unhandled `error` event, which ends the process; every app is protected now. Name and code only.
- The proof download refuses anything but `Sec-Fetch-Site: same-origin`, `none` or no header (a
  sibling subdomain, `same-site`, used to pass and could write audit lines).
- Staff pages measured by the smoke suite (`admin-app.smoke.ts`, the shared 250 KiB / 40 requests
  budget in `support/budgets.ts`): sign-in, queue, review and log, each in a browser that has cached
  nothing.

Our readings for support and accounts, 5.2c1 (2026-11-15), not asked; change any that are wrong:

- **Accounts are found by one whole email address and no other way.** No list, no partial or prefix
  match, no browsing: staff find the person who is asking, and can't harvest everyone's addresses
  (minimisation). The lookup is `POST /admin/users/lookup` with the address in the body, never a query
  string: an address in a URL reaches every access log on the way (the reset-token note applies).
  Throttled to 30 a minute per account. **The lookup answers only the account's id** (or none); the
  page it opens shows the name and address, and **opening that page is an audit line**,
  `user.viewed` (#77), written by `GET /admin/users/:id`, which like the proof download refuses a
  `Sec-Fetch-Site` other than same-origin or none. The removal is throttled to 5 a minute per admin
  (a per-day cap needs a second named throttler, not built).
- **Removing a second factor (#13, #77)**: one transaction under the account's row lock (`for no key
update`) deletes its `two_factors` row, clears `two_factor_enabled`, deletes every session, **revokes
  the password** (`accounts.password = null` on the credential account), deletes the account's
  `verifications` (old reset links, trusted devices), queues the `two-factor-removed` email and writes
  `user.two_factor_removed` with the note, sessions ended and `passwordRevoked`. A second admin
  pressing at once finds `NO_TWO_FACTOR`. The person gets back in through the emailed reset (Better
  Auth's reset makes the credential account's password again; tested end to end), then turns
  two-factor on. Why: a free-text note is the only proof of who asked, so the control must not be
  only as strong as the password (security review M1).
- **Not on staff, not on yourself** (`STAFF_ACCOUNT`, `OWN_ACCOUNT`): a stolen admin session must not
  be able to open the others' accounts, so staff recover by hand (GETTING_STARTED.md). Not asked.
- **The identity note is a ticket reference and the kind of check, up to 100 characters (#77), kept for
  good in the log.** Plain words: no control, format, default-ignorable (Hangul fillers), line or
  paragraph separator characters, one Unicode form (NFC); the owner-facing review note shares the
  rule. The screen says what not to write (names, ID numbers, document details), since nothing can
  erase an audit line. The email never carries it.
- **The email uses the public site's words** («έλεγχος ταυτότητας δύο παραγόντων», "two-factor
  authentication"), not "second step", and links to the account page where it is turned on again.
- **2026-11-15 · `AUDIT_ACTIONS`/`AUDIT_TARGETS`/`OUTBOX_EMAIL_KINDS` feed CHECK constraints, and the
  database package reads `@parkfairy/contracts` from `dist`.** Run `pnpm --filter @parkfairy/contracts
build` before `db:generate`, or the migration silently misses the new action (it did, once: the
  generated file only had the outbox kind).
- **2026-11-15 · A button can't wrap, so a long label in a row of filter buttons overflows a phone.**
  The new Greek audit action («Αφαίρεση ελέγχου ταυτότητας δύο παραγόντων από λογαριασμό») pushed
  `/el/audit` 150 px wide at 320 px (found by the smoke suite). The audit filter links now wrap
  (`h-auto whitespace-normal`).
- **2026-11-15 · A hook rule: don't read a ref inside a `handleSubmit` callback built during render**
  (`react-hooks/refs`). Move the focus into an effect keyed on the state that shows the question.

Answered by the product owner on 2026-11-15, after the security review of 5.2c1:

77. **Removing two-factor also cancels the password** (the person sets a new one by the emailed
    reset), with a throttle of 5 a minute per admin; **opening an account's page is audited**
    (`user.viewed`); **the identity note is a ticket reference only**, 100 characters, with the
    screen saying what not to write.

- **2026-11-15 · The staff app marks Greek in typed text and uses the 24-hour clock in Greek**
  (`components/marked-text.tsx`, `lib/clock.ts`: put `withClock(locale, …)` on every `dateTime`).
  Names, emails and notes go through `PersonName`/`MarkedText`; a language is shown in its own words
  with its own `lang`.
- **2026-11-15 · A throttled route throttles refusals too**, so a test that sends many bad bodies
  to `remove-two-factor` needs a new admin every few requests (the guard runs before validation).
- **2026-11-15 · Test order**: an action filter test must not expect rows another file creates
  (`admin.integration.test.ts` asserts rows only for `listing.approved`); audit rows survive, so a
  dev database hides the order problem a fresh one shows.

Answered by the product owner on 2026-11-15, for moderation (5.2c2):

78. **Suspending a listing lets staff choose, each time, whether to cancel its upcoming bookings**
    (drivers refunded in full and told). Unticked, bookings that exist stand; new ones are always
    blocked.
79. **The reason is shown to a listing's owner, never to an account's holder.** The listing's note is
    read by its owners as the review note is; an account's note stays in the audit log, and the
    person is told to contact support.
80. **Suspending an account changes none of its listings.** Staff are warned of the live listings it
    is the primary owner of and suspend them one by one; reinstating never republishes anything.
81. **Reinstating takes a note (audit only) and tells the person** (the owner for a listing, the
    holder for an account).

Our readings for moderation, 5.2c2 (2026-11-15), not asked; change any that are wrong:

- **A listing is suspended only from `published`, reinstated only from `suspended`**, under the listing's
  row lock, never for a listing staff own or manage (`OWN_LISTING`), never a draft (the same 404). A
  second admin finds `NOT_PUBLISHED` / `NOT_SUSPENDED`. The note is `reviewNote` and the owners read it
  on their dashboard under its own heading («Γιατί ο χώρος είναι σε αναστολή»); the owner API returns it
  for `suspended` as well as `changes_requested`. The email carries no reason: the page does.
- **The status sweep stays quiet**: moderation writes its own outbox rows (a random key each, since a
  listing can go down and come back more than once) and sets `notified_status` in the same transaction,
  so the sweep sends no "approved" after a reinstatement. The sweep's dedupe key (listing, status,
  submission) would have swallowed a second `published` email.
- **Cancelling bookings with a suspension (#78)** uses one transaction with the listing's lock held:
  every confirmed booking not yet begun is cancelled (`cancelled_by = 'owner'`, `cancelled_by_user_id`
  the staff member), refunded in full, `refund_status = owed`; the worker's five-minute refund sweep sends
  the refunds (no Stripe call while staff wait, since a listing can have many). Held bookings are left:
  a payment that arrives for one is refunded, as for any listing that is not live. Drivers get the
  ordinary cancellation email.
- **An account is suspended with `users.suspended_at`**, no reason column (the note is in the audit log
  only, #79). Effects: every session and reset link deleted, the person emailed without the reason, and
  three places refuse it: Better Auth's `session.create.before` hook (so a password, a second step or a
  reset all fail, after the password is right: only the holder learns it, code `ACCOUNT_SUSPENDED`), the
  API's `AuthGuard` (403 on every non-public route, a belt for a session opened in the same instant),
  and the sign-in screens, which say it. Nothing it holds changes (#80): its listings, bookings and
  payouts stand; staff's page for the account counts the live listings it is the primary owner of.
- **Never on yourself or on staff** (`OWN_ACCOUNT`, `STAFF_ACCOUNT`), as with removing two-factor.
  The four moderation routes and removal each have a 5-a-minute throttle per admin (`MODERATE_LIMIT`),
  **a bucket per route** (Nest keys it by class, handler and throttler), so 25 a minute across them: a
  shared ceiling would need a custom key (as `places-visitor.guard.ts` has), not built.
- **The audit log has four more lines** (`listing.suspended`, `listing.reinstated`, `user.suspended`,
  `user.reinstated`); a suspension's line holds the owners' note, whether bookings were cancelled and how
  many, and, for an account, the sessions ended.
- **The staff app's `NoteConfirm`** is the one two-step form (note, then a question that takes the focus,
  "not yet" back to the note) for suspend and reinstate, listings and accounts; callers give each action
  its own `key` (the same component at the same place would keep the first action's question), and
  a refusal that says the page is out of date is shown by the panel with the focus on it, since the
  refreshed page replaces the form it came from.
- **Closing the sign-in race**: Better Auth's `session.create.before` hook reads `suspended_at` before
  the insert, so a sign-in racing staff's transaction could insert a session after the delete. The
  `after` hook asks again and, if the account is suspended now, ends its sessions and refuses; the web
  and staff apps' `getSession` also read a suspended session as signed out.
- **Bulk cancel is set-based, 400 at a time** (`CANCEL_CHUNK`): one `update … returning` and one outbox
  insert per chunk, inside the suspension's transaction and the listing's lock. A listing with thousands
  of bookings still holds its lock for the length of the run; measure with 2k–5k seeded bookings. The
  cancellation emails queue ahead of other mail (about 2 a second at the sender's pace) and the refund
  sweep sends 20 pages every 5 minutes: bounded, but slow for a big listing.
- **Known, not changed**: staff-cancelled bookings are `cancelled_by = 'owner'`, so a dispute's evidence
  says the owner cancelled (`disputes.service.ts`); `refund_status = owed` with a transfer already made
  is refused by a check constraint (when Connect transfers start before the stay, bulk cancel could
  fail on it: recheck then); migrations 0038–0040 each drop and re-add the audit and outbox CHECKs
  without `NOT VALID` (pre-launch policy, and one migration would have done); audit notes (100
  characters of text about a person) and `user.viewed` lines are kept for good, so their retention and
  erasure need the adviser (#18, Phase 6); a suspended account's primary-owned listings stay live
  (#80) and reinstating a listing whose owner is suspended is allowed; a hold that exists when its
  listing is suspended is covered by the same `status !== 'published'` guards that stop any listing
  that isn't live (tested with other statuses in `bookings.integration.test.ts`).
- **The "reason" email has nowhere to point** for a suspended account: no support address exists yet, so
  its button goes to the site. Open with the other support-address note.

Answered by the product owner on 2026-11-16, for bookings and payments (5.2c3):

82. **Staff look a booking up by its reference, and can cancel it with a full refund**: a note for
    the log, the driver and the owners told. A new money action, throttled like the other
    destructive ones.
83. **A lost dispute is decided either way, per dispute** (#57): "Parkfairy bears it" releases the
    owners' payout as normal; "the owners bear it" cancels their transfers for that booking for
    good. A note, audited, the owners told.
84. **A failed refund can be retried, or marked settled** after the driver was paid another way,
    with a note in the audit log.
85. **A booking page shows staff the driver's account name, email and the plate**; opening one is an
    audit line, as opening an account is.

Our readings for bookings and payments, 5.2c3 (2026-11-16), not asked; change any that are wrong:

- **A booking is found by its reference and nothing else**: `POST /admin/bookings/lookup` takes it in a
  body (never a URL or a log) and answers an id, or none; opening the page (`GET /admin/bookings/:id`,
  refused for a cross-site `Sec-Fetch-Site`) is the `booking.viewed` line, since the driver's name, email
  and plate are on it (#85). There is no list of bookings.
- **Support cancels with `BookingsService.cancelForStaff`**: a confirmed booking that hasn't begun, under
  the listing's lock then the booking's, `cancelled_by = 'owner'` with `cancelled_by_user_id` the staff
  member, refund in full `owed` (only if paid), the driver told (`booking-cancelled`) and **every owner of
  the listing** told by a new kind (`booking-cancelled-by-staff`), who won't receive a share. The worker's
  sweep sends the refund. Asked twice, the second finds `NOT_CANCELLABLE`.
- **A failed refund is retried or settled** (#84). Retrying sets `refund_status = 'owed'`, clears the failed
  refund's id and adds one to `bookings.refund_attempts`; the worker sends it under the key
  `refund-cancelled-<booking>-<attempt>` (attempt 0 keeps the old key, so a refund sent before this is found
  again; the same key would hand back the failed refund for a day). Only while no payout was made
  (`transfer_status` is null): the check constraint forbids `owed` beside a transfer, and what was kept is
  final then, so `TRANSFER_MADE` and settle by hand. Settling is a new status `settled`, which keeps the
  failed refund's id and counts as settled for the transfer sweep. Retry and settle race under the
  booking's row lock: one wins, the other finds `REFUND_NOT_FAILED`.
- **A lost dispute is decided once** (#57, #83): `payment_disputes.decision` (`parkfairy_bears` |
  `owners_bear`), `decided_by`, `decided_at`, only for a `lost` dispute (a check). The booking's row is
  locked first, as the dispute is recorded and a transfer is marked. `heldByDispute` skips a dispute
  decided `parkfairy_bears`, so the transfer sweep pays on; `owners_bear` stays held for good. Every owner
  paid for the booking is told (`dispute-parkfairy-bears` or `dispute-owners-bear`, the booking's facts,
  never the driver). `check-money`'s count of lost disputes waiting leaves decided ones out.
- **Owners see it**: an earnings line held by a lost dispute decided against them says "Not paid: the bank
  decided for the driver" (`EARNING_HOLDS` gained `lost`), and such a booking isn't counted as coming.
  Known gap: a part already marked `sending` when its dispute is lost still counts in "on its way"
  (`sending` sums) though it will never go.
- **The payments page is three short lists** (lost disputes to decide, disputes open at the bank, failed
  refunds), up to 50 each with a "more" flag, on two partial indexes (`payment_disputes_undecided_idx`,
  `bookings_refund_failed_idx`). Open disputes are answered in Stripe's dashboard; the page only shows them.
- **Throttles**: the lookups 30 a minute, the four money actions 5 a minute each (`MODERATE_LIMIT`).
- **2026-11-16 · A client component that imports a contracts schema must import `@/lib/zod-jitless`
  first**, or zod builds its validators with `new Function` and the staff app's CSP (no `unsafe-eval`)
  reports it; `booking-actions.tsx` forgot, and the smoke suite's CSP check caught it.
- **2026-11-16 · A panel that stops being offered after its own refresh must stay mounted to say so**
  (`ChangePanel`'s `available`): the page refreshes after a change and then offers something else, which
  would take the "done" heading, and a stale refusal's reason, with it.

After the five reviews of 5.2c3 (2026-11-16), what changed and why:

- **2026-11-16 · A disputed booking can be neither cancelled nor have its refund retried** (`409 DISPUTED`):
  the bank has taken the money back already, so a second refund pays the driver twice. Settle the dispute
  (decide it) first. `cancelForStaff` answers `'disputed'`; `retryRefund` checks it under the booking lock.
- **2026-11-16 · "The owners bear it" needs a payout still held** (`409 NOT_HELD`): once the transfer was
  sent, or a booking was refunded in full, nothing is kept and a decision against the owners would be a
  false notice. `AdminDispute.payoutHeld` tells the page, which then offers only "Parkfairy bears the
  loss", and no owner email is queued when nothing is held.
- **2026-11-16 · Settle works after a retry too**: a refund asked again is `owed` with attempts > 0; if it
  fails again it is `failed`, and staff may settle it either way. `bookings_refund_failed_idx` covers failed
  OR owed-with-attempts, and the settled check (migration 0044) doesn't insist on a refund id, since a
  retry clears it.
- **2026-11-16 · `recordDispute`'s upsert never overwrites a decided dispute** (`decision is null`): a
  late Stripe event can't reopen what staff decided.
- **2026-11-16 · Money POSTs answer `Cache-Control: no-store`**, and `GET /admin/payments` is throttled
  like a lookup. Each route has its own bucket, so a hurried admin is not stopped by another route.
- **Known gaps, left on purpose** (none loses money; revisit with the adviser or in Phase 6):
  - owners' "on its way" sums still count a part marked `sending` whose dispute is then lost to the owners;
  - `ledgerMismatches` has no rule for `settled` refunds (the money moved outside Stripe, so no ledger
    entry exists; `refund_status = 'sent'` is the only one it checks against `refund_minor`);
  - when a second dispute still holds a booking, deciding one tells the owners as if the payout moved;
  - deleting a staff account is refused while it has decisions (`decided_by` restricts), as audit lines do;
  - migrations 0041 and 0042 swap the same outbox kinds and could be squashed before first deploy; the
    locks they take (table rewrites of `bookings` for the new check) matter only on a large table;
  - `decide` answers with the driver's name and email (the booking page shows them anyway, #85);
  - `open()` of an account reads, then writes its audit line, and returns the page only if the line was
    written (a failed insert is an error, never an unlogged page); it is two statements, not one
    transaction, so a read can be logged a moment after it happened.

Our readings for overstay reports, 5.2c4 (2026-11-17), not asked; change any that are wrong (#11, #76 are the decisions):

- **Who and when**: whoever runs the listing (owner, co-owner, manager) reports, once the stay is over and
  within `OVERSTAY_REPORT_DAYS` (14) of its end, for a confirmed booking that ended after they joined the
  listing (#35, as the list reads it). One report to a booking (`unique(booking_id)`); a second is
  `409 OVERSTAY_REPORTED`, a stay not over `BOOKING_NOT_ENDED`, too old `OVERSTAY_TOO_LATE`. A booking of
  another listing, a cancelled one and a hold are the same 404 as one that doesn't exist.
- **Recorded and triaged only (#76)**: no email, no money, no hold on a payout, and the driver is never told
  (an accusation that staff haven't looked into). Staff close a report with a note of 100 characters
  (`overstay.resolved`, on the booking in the audit log); owners then read "looked into and closed", never
  staff's note. The owner's own note is for staff only (300 characters, same character rules as staff notes).
- **Staff close other people's reports only**: not one about a listing they run (`OWN_LISTING`), nor one
  they made themselves, even if they no longer run the listing (security review).
- **The report page has no driver on it**: the driver's name and plate are on the booking's page, which
  staff reach by a link and whose opening is logged (#85). The queue is oldest first, by status, 25 a page.
- **2026-11-17 · "You reported…" is wrong for a co-owner or manager reading a report someone else made**,
  so the owners' list says "An overstay was reported on …"; only the line right after sending says "Report sent".
- **2026-11-17 · The report component stays mounted after sending** (`OverstayReport`): the refreshed list no
  longer offers the button the focus was on, so the line that says it was sent, and holds the focus, must
  belong to the same instance. Rendering the static states on the server would drop that line.
- **Phase 6 (retention, #18)**: `overstay_reports.note` and `.resolution` are free text that may name a
  driver or a plate; every foreign key restricts, so rows and the accounts behind them stay for good. The
  adviser sets how long, and what erasing a reporter or a former staff member does to them.
- **Left on purpose**: the closed list is oldest first like the open one (a year's closed reports are many
  pages; newest-first by `resolved_at` needs its own index and cursor); `audit_log`'s action check is dropped
  and re-added without `NOT VALID`, as 0038 to 0041 did (a scan under lock, small today); the staff note on
  an overstay is shown in the staff language's `lang` (Greek runs marked on English pages only).
- **Translations**: the Greek of this slice was written without a native speaker and sent to the product
  owner as a review form (2026-11-17); answers are in that page's `reviews` collection.

Answered by the product owner on 2026-11-17, for the feature-gap list (Phase 5A, built before Phase 6):

86. **Everything on the gap list is built before Phase 6**, as Phase 5A (slices 5A.0 to 5A.12 in
    progress.md). Phase 6 keeps its number, so every reference to it still holds. Phase 5A adds its
    privacy items to Phase 6's retention list (arrival instructions, saved vehicles, billing profiles,
    review comments, occupied-report notes, calendar feed tokens).
87. **Monthly bookings bill monthly from day one**: a saved card, one off-session charge per 30-day
    period, charged 3 days ahead, never a year ahead (the point of #19). New Stripe pieces: a customer per
    driver, consent text, SCA fallback. Built in test mode like the rest of Phase 4 (#46): live keys stay
    refused until #18 and #19 are answered.
88. **"Someone is in my space"**: the driver reports from the booking page and is **moved to a free space
    in the same listing, otherwise refunded in full**. The owner is told and can report the earlier driver
    through the existing overstay report (5.2c4).
89. **Reviews are mutual-reveal**: both sides rate after a completed stay; ratings stay hidden until both
    are in or 14 days pass. Drivers' ratings of listings are public; owners' ratings of drivers are seen
    only by owners and co-owners, as an average of at least 3.

Our readings for Phase 5A (2026-11-17), not asked; change any that are wrong:

- **Extending a stay is a continuation booking**: a normal booking starting where its parent ends
  (`continues_booking_id`), priced as its own stay (the daily cap does not span the join), with its own
  payment, payees and transfer. The owner's gap should apply once, after the last piece, so the parent
  waives its own: **`bookings_gap_check` ties `blocked_until` to `gap_minutes`**, so a parent can't just
  be cut back; 5A.5 adds a `gap_waived` flag the check understands (found while testing 5A.0, 2026-11-17).
  Monthly billing (#87) reuses the same link.
- **Statuses that hold a space** are one constant (`BLOCKING_STATUSES`), so request-to-book's `requested`
  and a monthly renewal's `scheduled` cannot be missed by a predicate.
- **Request-to-book** is a card authorisation (manual capture): the owner has `min(24 h, until the start)`
  to accept (capture) or decline (cancel); a decline or lapse moves no money. At most 3 open requests per
  driver; none for a stay starting in under 30 minutes.
- **A relocated driver keeps the price they paid**, and must report within 60 minutes of the start, once.
  A full refund is an exception to #38 (an owner can't cancel a stay under way) because the driver never
  got the space.
- **Calendar feeds carry no driver names or plates** (calendars sync to third parties), are reached by a
  secret token stored hashed and shown once, and re-check the owner's role on every fetch. Import never
  cancels a booking and is fetched only over https from public addresses.
- **Monthly periods are 30 days**, not calendar months (`MAX_BOOKING_DAYS` is 30); the long-stay discount
  tiers set the monthly price; on a request listing the owner approves the first period only.
- **The earnings estimator is an illustration** with its assumptions shown, never a promise, and the
  suggested price is never applied automatically. The lawyer (#18) should read the estimator's wording.
- **Statements use the sent date in Europe/Athens** (as the earnings months do) and carry no VAT until #18.
  Business accounts get receipts and a monthly CSV, not tax invoices (who issues them is #18).
- **Wallet passes (Apple, Google) are deferred**: they need developer and issuer accounts.

After the security review of 5A.0 (2026-11-17), what changed and why:

- **2026-11-17 · `bookings_continues_idx` counts live continuations only** (`status` in `BLOCKING_STATUSES`).
  The first version ignored status, so a continuation that lapsed or was cancelled would have taken the
  parent's only slot for good, and the stay could never be extended again. The migration guard in
  `packages/database/src/migrations.test.ts` holds this index to the same list as the exclusion constraint.
- **2026-11-17 · The iCalendar writer refuses days that don't exist and times past year 9999** (it first
  rolled `2026-02-31` over to March and wrote `+010000…` for far dates). It throws `RangeError`; **a feed
  must catch it per event and skip that event** (5A.7), or one bad closure row turns an owner's whole
  public feed into a 500. The writer sets no size cap either: callers cap events and rate-limit the feed.
- **`continues_booking_id` is never taken from a client** (5A.5): see progress.md.

- **2026-11-17 · Regenerating a migration you already applied locally needs both databases reset.** The API's
  `test/global-setup.ts` migrates `TEST_DATABASE_URL` (`parkfairy_test`) on every run, so a first version of
  0047 had landed there too, and the regenerated one failed with a vitest "Startup Error: code.charCodeAt
  is not a function" (the real error is "column already exists"; the stack mapper chokes). Reset each
  database (`alter table … drop column`, delete the last `drizzle.__drizzle_migrations` row) before applying
  the new file. Only for a migration that has not been committed or shared.
- **2026-11-17 · A cap can read `blocked_until` only through `gap_minutes`** (`bookings_gap_check`): see the
  5A.5 note above. Found by writing the constraint test first.

Our readings for 5A.1, arrival, fit and security (2026-11-18), not asked; change any that are wrong:

- **Sizes are whole centimetres**, height 100–500, length 200–1500, width 100–400 (`SPACE_LIMITS_CM`), kept
  on the space (`max_height_cm`…) with a CHECK. **A space with no stated limit fits any vehicle**: owners say
  what they know, so a driver's vehicle size leaves out only spaces that say they are too small. The listing
  shows the limits that exist and says nothing where there are none (never "any size").
- **A filter is asked of one free space.** Features and the vehicle's size must meet in the same space (a
  covered space and, elsewhere, a charger is not "covered with a charger"); security is the listing's.
  `freeSpaces` and the "from" price on a result count only the free spaces that meet the filter, since that
  is what the driver would book. Features, security and sizes are all optional query keys of
  `GET /parking/search` (`features`, `security`, `vehicleHeightCm`, `vehicleLengthCm`, `vehicleWidthCm`); a
  list may repeat its key or be comma-separated, and anything unknown is a 400 (a link edited by hand is
  quietly cleaned on the web side instead).
- **Arrival instructions are private, and held back until a cancel would cost something.** They can hold a
  gate code, so the public listing, search, featured list, owner lists and emails never carry them. A driver
  reads them (`Booking.arrivalInstructions`) only on a **confirmed** booking, **from when cancelling stops
  refunding in full** (24 hours before the start, or one hour for the shortest policy: `fullRefundUntil`,
  held to `refundMinor` by a test) **until 24 hours after the stay ends** (`ARRIVAL_INSTRUCTIONS_HOURS_AFTER`).
  Before that the booking says when (`arrivalInstructionsFrom`) and shows nothing. _Why:_ the security
  review of 5A.1 found that "from confirming" let anyone book a space weeks ahead, read the code and cancel
  for a full refund (nothing limits book-and-cancel). It is read **as the owner has them now**, not as a copy
  taken at booking (a gate code changes). A hold, a cancelled or expired booking and every other account get
  none. The description hint tells owners it is public. Phase 6's retention list gains them.
- **Open: an owner can't change the arrival instructions of a live listing.** They are part of the location
  step, which is locked once a listing is with staff or live (`isEditable`), so a gate code that changes
  can't be updated by the owner, though drivers read it as it is now. A small endpoint like closures' (#24,
  any status, no review, only booked drivers read it) would fix it; not built, waiting for a decision.
- **Open: staff review does not show the arrival instructions**, though every booked driver will read them
  (security review 5A.1, L2): free text that is never moderated. Decide with the owner-editing question.
- **Refusing a hold for a vehicle that does not fit (`VEHICLE_DOES_NOT_FIT`) waits for 5A.2**, where the
  vehicle is saved; this slice only filters search, which is advice, not a gate.
- **The search form's checkboxes are native `<input type="checkbox">`, not shadcn's Radix one**: the form is a
  GET form that works without JavaScript, and Radix's box can't be toggled (nor its choice kept) before
  hydration. An exception to "shadcn only", like `NativeSelect`; the owner forms, which are client forms,
  use the shadcn Checkbox.
- **2026-11-18 · An owner may have 50 listings (`OWNER_LISTINGS_MAX`)**, so an integration block that makes a
  listing per test runs out (and then every later test in the file fails, old ones too, with a bare 409).
  Share one listing in the block and reset it in `beforeEach`.
- **2026-11-18 · jsdom renders a server component's output inside `<ClientMessages>` with the trimmed
  messages** (the picker's `details`), so a namespace the browser never needs (`Features`) is "missing" there
  though it is fine in production. Test such a path in the browser (smoke), not in jsdom.

After the five reviews of 5A.1 (2026-11-18), what changed and why:

- **A size says its limits and which size it is**: `sizeHeightInvalid`, `sizeLengthInvalid`, `sizeWidthInvalid`
  (`Enter a length from 200 to 1500 cm`), not one "enter a whole number" for all three, which told someone who
  typed 99 to do what they had done. `SPACE_LIMITS_CM` and `SIZE_MESSAGES` live in the zod-free
  `validation.ts`, so the web's `validationArgs` can fill `{min}` and `{max}` in. On the search form only the
  size that is wrong is marked and described, and the summary links to it (one field per size, not one for
  "vehicle").
- **The search form's group legends are nouns** ("Space features", "Security"), not stems ("The space is"),
  because the checkbox labels are the badges' own noun phrases and the two must read together in both languages.
- **A limit says it is about the vehicle** ("Vehicles up to 190 cm high"), so it still reads right inside a
  radio's description, where the list's name is dropped.
- **Components that take server data tolerate what is missing** (`SecurityBadges`, `SpaceLimits`): the
  featured list is cached for five minutes across builds (`unstable_cache`), and a deploy is never in step on
  every server, so a new field can be absent for a while. A crash on `security.length` was only found because the
  smoke run met a cached list from the build before.
- **Greek for a single space is «θέση», for a listing «χώρος»** in the owner area (`Owner.spaces.*`); the search
  filters and demo text now follow it. The wording questions are in progress.md 5A.1.
- **Left, with reasons:** the repeated "(optional)" on every size label (a verbose read; the native speaker will
  say whether to drop the unit or the word); `bookings` migration 0047 adds a foreign key, a check and an index
  that lock the table while they validate, fine at today's size, `NOT VALID` then `VALIDATE` and a
  `CONCURRENTLY` index outside the migration runner before a big production table (performance review); the
  referenced side of that foreign key has no index either, so deleting a booking scans `bookings` (nothing
  deletes bookings yet; Phase 6's erasure will).
- **2026-11-18 · `next build` can fail with `SecurityFatalError` ("your version of Next.js is affected by a
  known security vulnerability") at random**: it asks the npm advisory service and, when that answers one way, stops
  the build; the next run passes. A failed build leaves the previous `.next` in place, so a smoke run after it
  tests the old code: check `apps/web/.next/BUILD_ID`'s time after a build. Upgrading Next.js is the real fix.
- **2026-11-18 · An error summary's links need a 24 px row each** (WCAG 2.5.8): with two or more problems they sit
  one above the other, and axe's `target-size` failed on the search page's summary only once a second error made
  a neighbour. The accessibility smoke list now has a two-error page.

Our readings for 5A.2, saved vehicles, favourites and booking again (2026-11-18), not asked; change any that are wrong:

- **Saved vehicles are the driver's alone**: a plate (kept normalized, as a booking keeps it), an optional nickname
  (40 characters), optional height, length and width in whole centimetres (a space's own limits), at most ten
  (`VEHICLE_LIMITS`), one entry to a plate. No "default" flag: the first saved is offered first, and on the
  booking page the one the space was held for. An owner never sees any of it, only a booking's plate. Plates and
  nicknames join Phase 6's retention list; the rows go with the account (cascade), unlike bookings.
- **The fit rule is `vehicleFitsSpace`**, the same reading as the search filter in SQL: a space with no stated
  limit takes anything, and a vehicle with no size said is never refused. It is checked at the hold
  (`VEHICLE_DOES_NOT_FIT`, nothing held), and again when confirming or paying, since the vehicle can be edited in
  between. It is advice, not a safety control: a plate typed that is not saved is never checked, and owners never
  see sizes. A typed plate that normalizes to a saved one is sent as that vehicle, so its size counts.
- **The hold does not set `vehicle_plate`**, only `vehicle_id`: `settlePayment` reads `vehicle_plate is not null`
  as "the driver went to pay", so a plate on a hold would let a late payment book it. The plate is set by
  `confirm` and `pay`, from the saved vehicle or as typed (which unties the booking from any vehicle). A booking
  keeps its own copy of the plate, so forgetting a vehicle only nulls the link (`on delete set null`).
- **`BookingConfirmInput` is a plate or a vehicle, never both**; a pair is a 400, not a choice for the server.
- **The vehicle read in `savedVehicleFor` is `FOR SHARE`**: forgetting it in another tab meanwhile would otherwise
  fail as a foreign key error (a 500) instead of `VEHICLE_NOT_FOUND`. The hold passes the space's limits it has read
  already. Saves go one driver at a time by an advisory lock (`vehicles:<id>`, `favourites:<id>`), so the count
  limits hold under concurrent presses; the database's unique constraints and CHECKs are behind them.
- **Favourites are published listings only**: a listing that stops being live drops out of the list and the heart's
  state is a 404, but the row stays and it comes back when the listing does. A hundred at most. A heart on the
  listing page (shown to a signed-in driver whether or not a stay is chosen, so the listing page now reads the
  session always), and the list at `/favourites`. Removing one comes back as `/favourites?removed=<slug>` with a
  notice that takes the focus (the button has gone), keyed per slug so a second removal is said too.
- **Book again** (`rebookStay`): the same wall-clock start and the same length, on the next day after today with
  the same weekday in the listing's zone, so a Monday habit is next Monday. One press holds the same space for the
  same vehicle (`RebookButton`), and a refusal is said beside the button with a link to the listing for those
  times. Only for a confirmed stay that is over in a space the owner has not removed (`canRebook`); `Booking`
  now carries `spaceId` and `vehicleId` for it.
- **A zod `transform` cannot be in a contract**: the OpenAPI emit throws "Transforms cannot be represented". The
  nickname's "empty is none" is in the service.
- **`openapi:emit` can fail once with a Redis `EPIPE`** (an unhandled ioredis error event while it exits); run
  `pnpm api:generate` again.
- **Server components inside `<ClientMessages>` are rendered with the trimmed messages in jsdom** (see 5A.1), so
  `RebookStay` puts its provider around the button alone. The cost: each rebookable card on the past bookings
  list carries `Rebook` and `BookingErrors` (about 1.2 KB English, 2.2 KB Greek, repeated; 20 cards a page).
  A single provider around the list is the cheaper shape for production; it needs those cards tested in the
  browser only. Not done, for the unit test's sake.
- **Migration 0049 adds a foreign key and an index to `bookings`** that lock it while they validate and build; fine
  at today's size, `NOT VALID` then `VALIDATE` and a `CONCURRENTLY` index before a large production table (as 0047).
- **Cancelled and released bookings keep `vehicle_id`** (only the plate is cleared): a link, not personal data, only
  returned to the booking's own driver. Phase 6 should know.
- **Greek shows a plate in Latin letters** (as the API normalizes it), which the form says. Whether to show the
  Greek-letter form is a product question for the native speaker, and the owner side shows the same plate.

Answered by the product owner on 2026-11-19, for 5A.3: reminders **2 h before a stay starts and 30 min before it ends**;
**one switch on the account page**, on by default; the pass has an **opt-in offline copy**; **one .ics per booking**
from the pass page (not attached to the confirmation email).

Our readings for 5A.3, reminders, the booking pass and the offline copy (2026-11-21), not asked; change any that are wrong:

- **A reminder is a sweep, not an event**: `enqueueBookingReminders` (every minute, in the email queue) writes outbox
  rows for confirmed stays inside a window, once each (the dedupe key is kind and booking id, with a `not exists`
  first so already-queued bookings never use up the limit). A stay confirmed later than the reminder's lead before it
  gets none (it would arrive with the confirmation); neither does a driver who turned them off, or a suspended
  account. At send time `reminderStillDue` asks again (the booking stands, the moment is ahead) and a stale one is
  marked sent unsent: a provider outage can hold a row for hours. The two emails carry no plate and no way in; the
  starting-soon one links to the pass, the ending-soon one to the booking. The ending sweep orders by `ends_at` on
  purpose, so the planner can't walk the starts index from the oldest confirmed booking.
- **The pass is a page of the driver's own, not a document**: `/bookings/:id/pass`, a confirmed booking only (a hold,
  a cancelled or an expired one has none), another account's the same 404. The QR holds the reference and nothing
  else (a test compares the drawn path), so a scan tells a stranger nothing and an owner's phone needs no account.
  It is opened by a **page load**, never a client navigation: only its own policy has `worker-src 'self'`
  (`allowsOfflinePass`), and a client navigation keeps the policy of the page it started from.
- **The calendar file leaves out the plate and the way in**, because a calendar syncs to services nobody chose. It is
  written by `writeIcs` (5A.0), in the page's language (`?locale=`, English by default), as a download with
  `private, no-store`. Greek summaries make a line longer than 75 octets, so a reader unfolds before comparing.
- **The offline copy is opt-in and the account's**: `public/pass-sw.js` is registered for one language's bookings
  (`/en/bookings/`), serves a pass only when the network is gone, and renews it when online; the page itself puts
  the copy in the `pass-v1` cache (assets first, the page last, so a failure leaves nothing half-kept) with when it
  stops being served in `x-keep-until` (a day after the stay). Only a response that contains the pass's own marker
  (`data-pass="reference"`) renews it: the page answers 200 for "can't read it" too. The headers that describe how
  a body travelled (`content-encoding`, `content-length`) are stripped before storing, or a compressed page would be
  decoded twice offline (it passed locally only because the dev server doesn't compress).
- **A device with no network can't ask who is signed in, so every copy is cleared when anyone can**: the sign-out
  button, and `PassGuard` in the root layout on every online page load (no session, another account, or past its
  time), which also removes the assets and unregisters the worker with the last pass. A session that ends while
  offline leaves the copy readable until the next online load; the hint says not to keep it on a shared device.
- **Gotchas found building it**: `caches.open` creates the cache, so the worker looks up with `caches.match(…,
{ cacheName })` and `caches.has` or a signed-out device grows an empty one; the page's `fetch` of itself must be
  `cache: 'reload'`; `Cache.put` of a streamed page holds the response back, so the worker caches inside
  `waitUntil`, after answering; a vm test of the worker file is the way to unit-test it (`lib/pass-sw.test.ts`,
  outside `public/`, which Next would serve).
- **A suspected-stale `pass-sw.js` is served `no-cache`** (`next.config.ts`), or browsers keep an old worker a day.
- **Migration 0050 adds two partial indexes on `bookings`** (confirmed, by `starts_at` and by `ends_at`) and a CHECK
  rebuild on `email_outbox`: fine at today's size; `CONCURRENTLY` and `NOT VALID` before a big production table (as
  0047 and 0049).
- **The worker's start-up purge must never delete the cache or unregister itself** (found by the smoke test): keeping a
  pass puts the assets in first and the page last, and a worker still activating (`ready` resolves while `activate`'s
  `waitUntil` is running) saw assets and no page and cleared everything. Only an expiry found while serving
  (`purgeExpired(true)`) and the page's own sweep (`sweepPasses`) clear it all.

Our readings for 5A.4, "someone is in my space" (2026-11-21), not asked; change any that are wrong (#88 is the decision):

- **The window is from the start of the stay to an hour after it** (`OCCUPIED_REPORT_MINUTES`), and ends with the stay if that is
  sooner (a stay already used isn't "occupied": security review). Before the start nobody is overstaying yet. Once to a booking
  (an update that finds `occupied_reported_at` null). An extension of another stay (`continues_booking_id`, 5A.5) can't be
  reported, and nor can a stay that one extends: both are support's (`OCCUPIED_NEEDS_SUPPORT`), or the chain would split.
- **Moved first, refunded only when nothing is free.** Free is the search's own predicate (`takenSpaceIds`: stays and running holds,
  the owner's gap included), in an active space other than the one reported, and one the saved vehicle fits (in SQL, before the
  limit; a vehicle with no sizes, or none saved, fits anywhere). In an order of each booking's own (a hash of the booking and the space), not by name: by name, reports made at once all reach for the same space and wait on one another's transactions in a line (a burst of eight failed on the 3 s statement timeout under a loaded machine). Each space is tried in a savepoint: the exclusion
  constraint has the last word, and **two moves to one space can end as a deadlock (40P01), not only a 23P01** (each sees the
  other's pending row; found by eight reports at once failing 500 one run in six). Both mean "taken, try the next". A round tries 5;
  four rounds, each reading what is free again, so a burst in one garage isn't refunded while spaces are free.
- **The price paid stays,** whichever space. `space_id` and `space_label` move; the old space is kept in `occupied_from_space_id`
  and `occupied_from_space_label`.
- **A space a car was found in stays out of other moves for overlapping stays** (it shows free once the first driver is moved out,
  but the car is there). Open: search and holds don't know it, so a driver can still book that space for those hours and find the
  car (security review 5). The owner's email is the protection today.
- **A refund is recorded `cancelled_by = 'owner'`** (the check allows driver and owner; adding a value touches 33 files) with no
  `cancelled_by_user_id`. What it was is in the `occupied_*` columns: the driver's page, the emails and the owner's list say it first.
  Staff's booking page still reads "owner" for it (not changed).
- **The claim can't be checked.** For a listing with one space the answer is always a full refund, and the owner's payout for that
  stay goes. Limits so far: once to a booking, within the hour, and a driver refunded twice in 90 days (`OCCUPIED_REFUNDS_PER_DRIVER`,
  `OCCUPIED_CLAIMS_DAYS`) goes to support. A move, which costs nobody anything, is never limited. Not done: holding the owner's
  payout on a refunded claim, a photo, an audit row. **Decide before live keys (#46).**
- **The owners are emailed under the daily per-driver cap** (L3), a claim counting one beside confirmations and cancellations. The
  driver's email says moved or refunded; the owner's names the occupied space and links to the past bookings of that listing, where
  "Report an overstay" is. It carries no name or plate. A disputed payment is refused (`OCCUPIED_NEEDS_SUPPORT`) rather than refunded
  twice (#82), but a move is fine.
- **The listing's lock is `FOR SHARE`, then the booking's `FOR UPDATE`,** as every other path takes them, so an owner can't remove a
  space or close the hours while a driver is being moved. The refund is asked of Stripe after the commit, as a cancel's is.
- **A CHECK passes on NULL.** `bookings_occupied_check` first read `outcome in (…)`, which a NULL outcome with a time and a label
  satisfied; the constraint test found it. State `is not null` in every arm (as the transfer check does).
- **Migration 0051** adds four nullable columns, a check, a foreign key, two partial indexes and rebuilds the outbox kind check:
  fine at today's size, `NOT VALID` then `VALIDATE` and a `CONCURRENTLY` index before a big production table (as 0047, 0049, 0050).
- **A migration applied locally and then regenerated** needs both databases put back by hand (drop what it added, delete the last
  `drizzle.__drizzle_migrations` row) before the new file is applied; done twice here.

Our readings for 5A.5, extending a stay under way (2026-11-22), not asked; change any that are wrong:

- **Only a stay under way** (confirmed, begun, not over) is extended, by 30, 60, 120 or 240 minutes (`EXTENSION_MINUTES`). An
  extension is itself extended from its own page once it is under way, so a chain grows one piece at a time; the stay it
  carries on from answers `EXTENSION_EXISTS` once one is confirmed. A held one can be chosen again (the earlier hold goes).
- **Priced as a stay of its own** from where the stay ends (#87's reading: the daily cap doesn't span the join), with the space's
  rate and the listing's price rules now, the stay's cancellation policy (what the driver agreed to), the listing's gap now.
- **The car is the stay's**: the hold copies `vehicle_id`, and confirming or paying takes the stay's plate whatever the body says
  (security review: the owner would otherwise see one car arrive and another extend).
- **The gap comes once, after the last piece.** `gap_waived` makes `blocked_until = ends_at` (`bookings_gap_check` knows it). It is
  set and cleared only by triggers (0053), because a continuation stops being live by many paths (the hold sweep in SQL among them):
  BEFORE a live continuation is written the parent is shortened, so the exclusion constraint sees it; AFTER one stops being live the
  gap comes back, unless the time was taken meanwhile (only possible by hand in the database, or if the owner lowered the gap), when
  the exclusion violation is swallowed and the gap stays waived. The statuses in the triggers are `BLOCKING_STATUSES` (a test).
- **The triggers lock the parent after its continuation**, so everything that locks both must do it in that order: `extendIn` locks
  the driver's live extension before the stay, and holds and extensions retry a deadlock (40P01), as the occupied-space move does.
  The listing's lock still comes first.
- **A late payment for an extension is kept while time is left in it** (`confirmPaid`): its start is where the driver's stay ends,
  which can pass while they pay, and they are parked all along. Not when its stay was called off meanwhile (an orphan): refunded.
- **What else knows**: no "ending soon" for a stay with a live extension (at enqueue and at send time), no "starting soon" for an
  extension; no overstay report on a stay with a confirmed one (`BOOKING_NOT_ENDED`, and `canReportOverstay` false); no "someone is
  in my space" on a stay with a live one (support's). The owner sees the extension as a booking of its own.
- **`canExtend`, `extension` and `continues` are filled for one booking's page only** (`extrasOf`, two reads on the continues index);
  a list says false and null, as it never offers extending.
- **Times on the booking page are the listing's zone** (the extension form and the link to an extension), with the weekday when the
  extra time runs past midnight.
- **Gotchas found building it**: a stay put at `now()` in SQL ends at microseconds, and an extension starting at the same instant from
  a JavaScript `Date` (milliseconds) overlaps it by a fraction of a millisecond; the API only ever writes milliseconds, so tests must
  too. A debug `.then` on a supertest call made the test finish early and its cleanup delete rows under the request still running,
  which looked like the database losing them. A Python `replace(…, 1)` matched the first of two identical lines and put the occupied
  move's deadlock handling in `confirmPaid` (found and moved back): give each replacement enough context to be unique.
- **Migrations 0052 and 0053** rebuild `bookings_gap_check` (a scan of `bookings`) and add two triggers every insert and status change
  evaluates by their `WHEN` clauses: fine at today's size; `NOT VALID` then `VALIDATE` before a big production table.
- **2026-11-22 · A self-referencing foreign key needs a plain index on the referencing column.** `continues_booking_id` (0047) had
  only the live-only unique index, so every delete from `bookings` made Postgres scan the table to check nothing still pointed at
  the row (no action checks every status). 80 ms a row at a million rows; `bookings_continues_fk_idx` (0054) makes it 4 ms for 200.
  Build it `CONCURRENTLY` outside the runner before a big production table.
- **2026-11-22 · Watch:** `admin-moderation.integration.test.ts` "is never on yourself or on staff" timed out at 5 s once under the
  full parallel run (it signs up and enrols several staff accounts); passes alone.

Our readings for 5A.6, suggested pricing and the earnings estimator (2026-11-22). Asked of the product owner: the suggestion is
**the median of live listings nearby** (1 km, else the area), and the estimator uses **the area's real occupancy**, a GET form on
the home page and the /owner landing. The rest is ours; change any that are wrong:

- **Advice from public figures only, never applied.** The suggestion reads published listings' own prices, in the listing's
  currency, its own row left out, from 3+ listings of 3+ owners (`PRICE_INSIGHT_MIN_LISTINGS`; an unowned listing, the demo
  data's, counts as its own owner). The owner presses "Use these prices" to fill the fields; nothing is saved until the step is.
- **An area's occupancy is a competitor's business, so the estimate says as little as it can.** The security review showed an
  exact per-area figure with an exact listing count and a city fallback gave one garage's bookings away: by dominance (most of
  the stays at one listing), by subtraction (the city's total less the other areas'), or by watching the answer change the hour
  a listing went live or away. So: it speaks only from 10+ stays (`ESTIMATE_MIN_BOOKINGS`) whose listings belong to 3+ owners,
  none with over half the booked time (`ESTIMATE_MAX_OWNER_SHARE`); **no fallback to the city**; minutes a day to the half
  hour (`ESTIMATE_MINUTES_STEP`) and **no count of listings**; one answer per area per UTC day (the window is whole days, the
  API caches until midnight). Left: an owner of some of an area's listings can still subtract their own; the cap bounds what is
  left. Changing any of this needs the same review again.
- **The figure is hourly pricing only** (minutes × median rate × 30 days, less the commission now, rounded down to the euro),
  so daily caps and long-stay discounts, which only lower it, are left out and the page says so. Whole euros on the headline:
  cents would claim a precision it lacks.
- **The answer is a fragment of a GET form** (`#estimate`, `tabIndex=-1`): the browser moves the focus there after the reload,
  with or without JavaScript. Axe can't run in a context with JavaScript off (Playwright's evaluate hangs until the test times
  out), so the no-script smoke test checks reflow and focus and leaves axe to `accessibility.smoke.ts`.
- **A smoke `beforeAll` runs once per worker**: a spec that inserts shared rows there needs `describe.configure({ mode:
'serial' })`, or the rows go in once per worker (the first run counted six listings for three). It also clears what a run
  stopped early left (`removeMarket('smoke-market')`).
- **Caches stack:** the web's `unstable_cache` (1 h, on disk in `.next/cache`, served stale while it refreshes) over the API's
  day. An area asked about locally before the smoke market exists can answer "too little" to the next run for a while; clear
  `.next/cache` if `pricing-help.smoke.ts` says so. A commission change reaches the estimate by the next day.

Answered by the product owner on 2026-11-22, for 5A.7 (calendar sync):

90. **A block is timed, on the half hours, on one space, and refused while a booking meets it** (a running hold counts,
    the owner's gap counted), until the owner cancels it with the driver refunded (as closures, #27).
91. **One feed per space** (and per person: each who runs the listing has their own address).
92. **An imported calendar is tied to one space and fetched every 30 minutes**; its events block that space. A booking
    already made here is never cancelled; the listing's owners are emailed of a clash.
93. **Owners, co-owners and managers** may do all of it (#69 gave managers closures and cancels).

Our readings for 5A.7 (2026-11-22), not asked; change any that are wrong:

- **A block is not a booking** (`parking_space_blocks`, migration 0055): no money, no driver, so not in `bookings` or its
  exclusion constraint. `takenSpaceIds` (search, the listing page, moves) unions blocks in; a hold, a confirmation, an
  extension and a late payment ask `spaceBlocked` of their one space. A block and a booking can't be written over one
  another because both are written under the listing's row lock (a hold `FOR SHARE`, a block or an import's save `FOR NO
KEY UPDATE`). An owner's blocks never overlap (an exclusion constraint for `source = 'owner'`); imported ones may.
- **What a feed holds**: the space's confirmed bookings, its owner blocks and the listing's whole-day closures, a month back
  and 400 days ahead, 2000 events at most. No names, plates, references, notes or address; UIDs are hashes of our ids, not
  the ids. **Imported blocks are left out**, or two sites importing each other would keep an event alive for ever. Part-day
  closures are left out too (a feed shows when the space can't be had at all). A bad row is skipped (`writeIcs`'s
  `onInvalid`), never a 500. Its language is the one it was made in; making a new address takes the page's.
- **Feeds end with the person**: read only while they run the listing and aren't suspended, nothing from a space out of use,
  and dropped (`dropCalendarFeeds`) when a co-owner or manager is removed or leaves, so an invitation back can't wake an old
  address. Imports stay with the listing when the person who added them goes.
- **An import keeps only times**: summaries and descriptions are never read (other sites put guests' names and phones
  there). A repeating event counts once (no RRULE expansion; the page says so). A floating time or an unknown TZID (Outlook's
  Windows names) is read on the listing's clock. A fetch that fails keeps the last good blocks (a site down for an hour
  shouldn't free a space it booked) and waits twice as long each time, six hours at most.
- **Fetched only for what can be booked**: listings in review, sent back or live, spaces in use, owners not suspended; 60
  imports an account. Without these, one account's 50 drafts × 500 spaces × 3 could fill the one queue (security review).
  A run claims 12 at a time, four fetching at once, and claims again while claims come back full and 40 s are left.
- **The SSRF guard is the socket's own lookup** (`apps/worker/src/calendar/safe-fetch.ts`): every address a name resolves to
  is checked and the connection goes to the one checked, so rebinding can't slip between a check and a connect. Then:
  IPv4 deny-list, IPv6 global unicast only less a deny-list, redirects (three) checked as the first, port 443, 1 MiB,
  15 s, identity encoding, no pooled sockets. The contract (`calendarUrlProblem`) refuses IP literals, local names (with or
  without a trailing dot), credentials and other ports before anything is saved.
- **An unchanged calendar writes nothing but its times**: the save compares what was fetched with the stored blocks first
  and only takes the listing's lock and rewrites them when they differ (performance review: 500 rows and ~2 MB of WAL a
  save otherwise).
- **The import's address is stored encrypted** (asked of the product owner, 2026-11-22: encrypt it): `url_encrypted` is
  `FieldCrypto` (AES-GCM) bound to the import's own id, and `url_hash` (an HMAC under the same key, its context versioned
  and per space: `calendar-import-url:v1:<space>`) is what the one-per-space index compares. **A key of its own,
  `CALENDAR_URL_KEY`, never `OWNER_DATA_KEY`**: the worker, which fetches and parses untrusted calendars, needs it, and a
  bug there must not reach the tax numbers (security review). The API and the worker hold the same value; in the worker
  only the calendar's jobs get it. Locally it is derived from the session secret with its own label (`calendar-urls:`),
  which the worker allows only when `BETTER_AUTH_URL` is set to this machine. The helper moved to `@parkfairy/database`
  for the worker. A row that won't decrypt is logged as an error and put off six hours; the owner's page says nothing.
- **A paid hold an imported block lands on is refunded**, as a hold whose space someone else took (#3): a hold is not a
  booking, so "an import never cancels a booking" holds.

Gotchas found building 5A.7 (2026-11-22):

- **One Node `BlockList` with an IPv6 rule for `::ffff:0:0/96` matches every IPv4 address** checked against it as `ipv4`:
  the first version refused the whole public internet. Keep one list per family (the safe-fetch tests caught it).
- **A Zod `.transform()` in an input contract breaks `api:generate`** ("Transforms cannot be represented in JSON Schema").
  Validate the raw form in the schema and rewrite it in the service (`asHttpsCalendarUrl` for `webcal://`).
- **The API's integration tests load `@parkfairy/database` from its build**: a change there (or a deliberate break to see
  a test fail) needs `pnpm --filter @parkfairy/database build` first, or the tests run the old code.
- **ICS text escapes commas** (`\,`), so a test of a calendar name with a comma compares with `String.raw`; and lines over 75
  octets fold, so unfold (`replaceAll('\r\n ', '')`) before comparing.
- **`requestAnimationFrame` focus loses to a slow render under the parallel test run**: move the focus with
  `useFocusAfterRender` (an effect after the element exists), as the other owner forms do.
- **A component whose message region sits inside a branch that unmounts loses what it said**: `AddImportForm` keeps one
  wrapper for both its states so "Added" survives the refresh that hides the field at the limit.
- **2026-11-26 · Old drafts in `parkfairy_test` turn into a batch of onboarding reminders once they are 3 days old**, and
  `listing-managers.integration.test.ts` ("is sent the manager's invitation") claims only the 200 oldest pending emails,
  so it fails after a few days without a fresh test database. Not a bug of the code: clear them
  (`delete from email_outbox where status = 'pending' and kind = 'onboarding-reminder'` in `parkfairy_test`), or give
  that test a claim that can't be crowded out.
- **2026-11-26 · A gate run stopped part-way leaves test rows behind** (its `afterAll` never runs): a rerun may then
  meet them. Let a run finish, or clear what it left, before trusting a failure that follows one.

Answered by the product owner on 2026-11-26, for 5A.8 (request-to-book):

94. **Request-to-book is a listing setting of its own**, which owners and co-owners (not managers) switch at any
    status, live included, with no staff review (as closures, #24). It applies to bookings held after the switch; open
    requests still need an answer.
95. **Owners, co-owners and managers answer requests** (#69: they run the bookings). All of them hear of a request;
    the first answer counts.
96. **A decline carries one reason from a set list** (the space isn't available, the vehicle won't fit, other), and
    the driver sees it. No free text.
97. **Search labels request listings and has an "instant booking only" filter**; the listing page says the owner
    answers within 24 hours.

Our readings for 5A.8 (2026-11-26), not asked; change any that are wrong:

- **A request is a hold paid by a card authorisation**, not a new kind of row: `is_request` is copied from the listing
  at the hold (a later switch never changes how a booking under way settles), the PaymentIntent is `capture_method:
manual`, and `requires_capture` (our `authorized`) makes it `requested`, with `hold_expires_at` the owners' deadline
  (`least(now() + 24 h, starts_at)`, on the database's clock). So `requested` is in `BLOCKING_STATUSES` and
  `LAPSING_STATUSES`: availability frees the space at the deadline with no new predicate anywhere.
- **Accepting is a capture confirmed by `confirmPaid`**, as any payment confirms a booking: the checks run under the
  locks first (so a closed listing or a blocked space is refused before any money moves), Stripe is asked outside them,
  and money that arrives for a request that can't stand any more is refunded in full, as a late payment is (#3). The
  answer is 204 only when the booking stands, read after settling.
- **The claim**: between the checks and the capture the request is marked as being accepted (`answered_at` and who, still
  `requested`) for `REQUEST_ACCEPT_CLAIM_MINUTES` (2). A decline, a withdrawal and the lapse sweep refuse or skip it, so
  the first answer (#95) isn't turned into a capture and a refund by a later one. A capture that fails gives the claim
  back. Support's takedown ignores it (its refund is the price of that race). Found by the test and security reviews.
- **Nothing moves money on a decline, a lapse or a withdrawal**: the authorisation is called off at once where a person
  waits (`releaseAuthorization`), else by the payments sweep, which takes authorisations at once (no late payment to
  wait for, unlike a pending one's hour). The plate goes with it (it was only for a booking).
- **A withdrawal names itself** (`{ withdraw: true }` on the cancel route) and is `REQUEST_NOT_OPEN` once the booking is
  anything but a request: a page left open while the owner accepted would otherwise cancel the booking under its policy,
  perhaps for nothing back (security review).
- **Limits**: 30 minutes' lead at the hold, 15 at the payment and the authorisation (a hold kept up to ten times would
  otherwise reach the owners with minutes left); three open requests per driver, counted under a per-driver advisory lock
  (`pg_advisory_xact_lock`), since authorisations of several old holds can land at once under different listings' locks.
- **The decline reasons are a set list** with two the system gives (`no_answer`, `listing_unavailable`) that the owner
  can't pick; the driver sees the reason on the page and in the email, and a takedown's email doesn't say the owner did it.
- **Extensions (5A.5) of a request listing's stay are instant** (the stay was accepted): `bookings_request_check` makes
  an extension never a request. Monthly bookings (#87) will approve the first period only.
- **Managers hear of requests too** (#95), capped per listing per driver (they have no listings of their own to count
  across); owners' caps count a request from its hold.

Gotchas found building 5A.8 (2026-11-26):

- **Python's `open()` on Windows reads cp1252 and writes CRLF** by default: an edit script mangled `’` into U+FFFD and
  turned three files to CRLF. Open with `encoding='utf-8', newline=''`.
- **A lapsed request not swept yet still meets the exclusion constraint**, though availability says the space is free
  (as a lapsed hold does): `clearForHold` lapses the space's requests (`lapseUnansweredRequests` with its `spaceId`, on
  the database's clock) before inserting, as it expires lapsed holds.
- **Adding a status that takes a space means rebuilding the exclusion constraint** (no concurrent build exists for one),
  the GiST probe and the gap triggers, all under the table's lock: ~22 s for the constraint alone at a million narrow rows
  (performance review). Modelling the next one (a monthly renewal) as a sub-state of an existing status would avoid it.
- **`admin-moderation.integration.test.ts` can time out at 5 s under the full parallel `pnpm test`** (web and API at
  once on this machine); alone it passes. Not caused by this slice.
