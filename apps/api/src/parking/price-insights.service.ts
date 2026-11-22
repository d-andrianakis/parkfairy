import { Inject, Injectable } from '@nestjs/common';
import {
  type AreaId,
  type CURRENCIES,
  type EarningsEstimate,
  ESTIMATE_MAX_OWNER_SHARE,
  ESTIMATE_MIN_BOOKINGS,
  ESTIMATE_MINUTES_STEP,
  ESTIMATE_WINDOW_DAYS,
  findArea,
  MAX_BOOKING_DAYS,
  PRICE_INSIGHT_MIN_LISTINGS,
  PRICE_SUGGESTION_RADIUS_METERS,
  type PriceSuggestion,
  type PriceSuggestionBasis,
  roundPriceMinor,
} from '@parkfairy/contracts';
import { type Database, type GeoPoint, schema } from '@parkfairy/database';
import { type SQL, sql } from 'drizzle-orm';

import { DB } from '../database/database.module.js';

const listing = schema.parkingLocations;
const space = schema.parkingSpaces;
const booking = schema.bookings;
const settings = schema.platformSettings;

const DAY_MS = 24 * 60 * 60 * 1000;
const daysBefore = (date: Date, days: number) => new Date(date.getTime() - days * DAY_MS);

type Currency = (typeof CURRENCIES)[number];

interface MarketRow extends Record<string, unknown> {
  listings: number;
  owners: number;
  hourly: number | null;
  capped: number;
  daily: number | null;
}

interface OccupancyRow extends MarketRow {
  space_minutes: number | null;
  bookings: number;
  booked_minutes: number | null;
  /** Owners whose listings had booked time in the window, and the most any one of them had. */
  contributors: number;
  top_minutes: number | null;
}

/** One listing's owner, or the listing itself where nobody has claimed it (the demo data). */
const ownerKey = sql`coalesce(l.owner_id::text, l.id::text)`;

/** The live listings `where` picks out, in one currency, and their middle prices. */
function market(where: SQL, currency: Currency) {
  return sql`select l.id, ${ownerKey} as owner_key, l.hourly_rate_minor, l.daily_max_minor
    from ${listing} l
    where l.status = 'published' and l.currency = ${currency} and ${where}`;
}

const marketFigures = sql`count(*)::int as listings,
  count(distinct m.owner_key)::int as owners,
  (percentile_cont(0.5) within group (order by m.hourly_rate_minor))::float8 as hourly,
  count(m.daily_max_minor)::int as capped,
  (percentile_cont(0.5) within group (order by m.daily_max_minor))::float8 as daily`;

/** Enough listings, from enough owners, that the figures are a market's and no one's own. */
const enough = (row: MarketRow | undefined): row is MarketRow & { hourly: number } =>
  row !== undefined &&
  row.listings >= PRICE_INSIGHT_MIN_LISTINGS &&
  row.owners >= PRICE_INSIGHT_MIN_LISTINGS &&
  row.hourly !== null;

/**
 * The booked time comes from enough owners, none of them most of it: else the figure is one
 * garage's occupancy with others' empty listings around it (security review 5A.6).
 */
const contributes = (row: OccupancyRow) =>
  row.bookings >= ESTIMATE_MIN_BOOKINGS &&
  row.contributors >= PRICE_INSIGHT_MIN_LISTINGS &&
  row.booked_minutes !== null &&
  (row.top_minutes ?? 0) <= row.booked_minutes * ESTIMATE_MAX_OWNER_SHARE;

/**
 * Pricing help (5A.6) from what live listings show. Public prices only, aggregated over at least
 * PRICE_INSIGHT_MIN_LISTINGS listings from as many owners, so no single owner's figures come out.
 */
@Injectable()
export class PriceInsightsService {
  private readonly estimates = new Map<
    AreaId,
    { expires: number; value: Promise<EarningsEstimate | null> }
  >();

  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * The middle prices of live listings near `point` (the listing itself left out), or else of its
   * area. Null when neither has enough, or the listing has no place yet.
   */
  async suggest(subject: {
    id: string;
    location: GeoPoint | null;
    areaId: AreaId | null;
    /** The column's own CHECK holds it to CURRENCIES. */
    currency: string;
  }): Promise<PriceSuggestion | null> {
    const currency = subject.currency as Currency;
    const others = sql`l.id <> ${subject.id}`;
    const tries: [PriceSuggestionBasis, SQL][] = [];
    if (subject.location) {
      const { longitude, latitude } = subject.location;
      const point = sql`ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography`;
      tries.push([
        'nearby',
        sql`${others} and ST_DWithin(l.location, ${point}, ${PRICE_SUGGESTION_RADIUS_METERS})`,
      ]);
    }
    if (subject.areaId) tries.push(['area', sql`${others} and l.area_id = ${subject.areaId}`]);

    for (const [basis, where] of tries) {
      const { rows } = await this.db.execute<MarketRow>(
        sql`select ${marketFigures} from (${market(where, currency)}) m`,
      );
      const row = rows[0];
      if (!enough(row)) continue;
      return {
        basis,
        listings: row.listings,
        hourlyRate: { amountMinor: roundPriceMinor(row.hourly, 10), currency },
        dailyMax:
          row.capped >= PRICE_INSIGHT_MIN_LISTINGS && row.daily !== null
            ? { amountMinor: roundPriceMinor(row.daily, 100), currency }
            : null,
      };
    }
    return null;
  }

  /**
   * How booked an area's spaces were over the last ESTIMATE_WINDOW_DAYS whole days, with its middle
   * rate and the commission now: what the estimator multiplies. Null unless enough owners took
   * part (see `contributes`). Kept until the window moves, at the next UTC midnight: the figures
   * come from whole days, so one computation a day per area is all there is to know, and the
   * answer changes no more often than that (security review 5A.6: hourly answers let someone time a
   * listing going live or away and read its bookings off the difference).
   */
  estimate(areaId: AreaId, now = Date.now()): Promise<EarningsEstimate | null> {
    const cached = this.estimates.get(areaId);
    if (cached && cached.expires > now) return cached.value;
    const value = this.computeEstimate(areaId, now);
    const nextMidnight = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
    this.estimates.set(areaId, { expires: nextMidnight, value });
    // A failure is not kept: the next visitor asks again (unless a newer try took its place).
    value.catch(() => {
      if (this.estimates.get(areaId)?.value === value) this.estimates.delete(areaId);
    });
    return value;
  }

  private async computeEstimate(areaId: AreaId, now: number): Promise<EarningsEstimate | null> {
    if (!findArea(areaId)) return null;
    const to = new Date(Math.floor(now / DAY_MS) * DAY_MS);
    const from = daysBefore(to, ESTIMATE_WINDOW_DAYS);
    const row = await this.occupancy(areaId, from, to);
    if (!enough(row) || !contributes(row) || !row.space_minutes) return null;
    const exact = (row.booked_minutes ?? 0) / (row.space_minutes / 1440);
    const [setting] = await this.db.select({ bps: settings.commissionBps }).from(settings);
    if (!setting) throw new Error('Platform settings missing');
    return {
      windowDays: ESTIMATE_WINDOW_DAYS,
      bookedMinutesPerDay: Math.min(1440, roundPriceMinor(exact, ESTIMATE_MINUTES_STEP)),
      hourlyRate: { amountMinor: roundPriceMinor(row.hourly, 10), currency: 'EUR' },
      commissionBps: setting.bps,
    };
  }

  /**
   * One statement: the area's market, the minutes its active spaces existed in `[from, to)`, and the
   * minutes of confirmed stays inside it, per owner, so `contributes` can see who they belong to. A
   * stay is at most MAX_BOOKING_DAYS long, so one that overlaps the window started after `from`
   * less that: a bound the starts index can use.
   */
  private async occupancy(areaId: AreaId, from: Date, to: Date): Promise<OccupancyRow | undefined> {
    const earliest = daysBefore(from, MAX_BOOKING_DAYS + 1);
    const { rows } = await this.db.execute<OccupancyRow>(sql`
      with m as (${market(sql`l.area_id = ${areaId}`, 'EUR')}),
      per_owner as (
        select m.owner_key, count(*)::int as bookings,
          sum(extract(epoch from (least(x.ends_at, ${to}::timestamptz) - greatest(x.starts_at, ${from}::timestamptz))))::float8 / 60 as minutes
        from ${booking} x
        join m on m.id = x.location_id
        where x.status = 'confirmed'
          and x.starts_at >= ${earliest}::timestamptz
          and x.starts_at < ${to}::timestamptz
          and x.ends_at > ${from}::timestamptz
        group by m.owner_key
      )
      select ${marketFigures},
        (select sum(extract(epoch from (${to}::timestamptz - greatest(s.created_at, ${from}::timestamptz))))::float8 / 60
          from ${space} s
          where s.location_id in (select id from m) and s.is_active and s.created_at < ${to}::timestamptz
        ) as space_minutes,
        (select coalesce(sum(bookings), 0)::int from per_owner) as bookings,
        (select sum(minutes) from per_owner) as booked_minutes,
        (select count(*)::int from per_owner where minutes > 0) as contributors,
        (select max(minutes) from per_owner) as top_minutes
      from m`);
    return rows[0];
  }
}
