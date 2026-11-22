import {
  type AreaId,
  AREAS,
  CITIES,
  type EarningsEstimate,
  ESTIMATE_SPACES_MAX,
  ESTIMATE_WINDOW_DAYS,
  estimateMonthlyMinor,
  findArea,
} from '@parkfairy/contracts';
import { Button } from '@parkfairy/ui/components/button';
import { Card, CardContent } from '@parkfairy/ui/components/card';
import { FieldLabel } from '@parkfairy/ui/components/field';
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from '@parkfairy/ui/components/native-select';
import { useFormatter, useTranslations } from 'next-intl';

export type EstimateState = EarningsEstimate | null | 'unavailable';

/** The area asked about, if it is one we know. */
export function estimateArea(raw: string | string[] | undefined): AreaId | null {
  return typeof raw === 'string' ? (findArea(raw)?.id ?? null) : null;
}

const SPACE_CHOICES = Array.from({ length: ESTIMATE_SPACES_MAX }, (_, index) => index + 1);

/**
 * What a space like the visitor's earned (5A.6): a GET form, so it works without JavaScript and an
 * answer is a link. The figures come from the area's real bookings (the API keeps too few listings
 * from saying anything); the page shows every assumption, and says it is no promise.
 */
export function EarningsEstimator({
  action,
  area,
  spaces,
  estimate,
  asked = false,
  headingLevel = 'h2',
}: {
  /** This page's path, localized; the answer lands on `#estimate`. */
  action: string;
  area: AreaId | null;
  spaces: number;
  /** Undefined until an area is asked about. */
  estimate?: EstimateState;
  /** The form was sent (with no area, or one we don't know): say what is missing. */
  asked?: boolean;
  headingLevel?: 'h2' | 'h3';
}) {
  const t = useTranslations('Estimator');
  const tAreas = useTranslations('Areas');
  const tCities = useTranslations('Cities');
  const format = useFormatter();
  const Heading = headingLevel;
  const Sub = headingLevel === 'h2' ? 'h3' : 'h4';
  const missingArea = !area && asked;
  const money = (amountMinor: number, currency: string) =>
    format.number(amountMinor / 100, { style: 'currency', currency });

  return (
    <Card>
      <CardContent className="grid gap-4">
        <div className="grid gap-1">
          <Heading id="estimator-heading" className="text-xl font-semibold tracking-tight">
            {t('heading')}
          </Heading>
          <p className="text-muted-foreground">{t('lead', { days: ESTIMATE_WINDOW_DAYS })}</p>
        </div>
        <form
          method="get"
          action={`${action}#estimate`}
          aria-labelledby="estimator-heading"
          className="flex flex-wrap items-end gap-4"
        >
          <div className="grid gap-2">
            <FieldLabel htmlFor="estimate-area">{t('area')}</FieldLabel>
            <NativeSelect
              id="estimate-area"
              name="area"
              defaultValue={area ?? ''}
              className="min-w-56"
              // Sent without one: the answer below says it is what is missing.
              aria-invalid={missingArea || undefined}
              aria-describedby={missingArea ? 'estimate-pick-area' : undefined}
            >
              <NativeSelectOption value="">{t('chooseArea')}</NativeSelectOption>
              {CITIES.map((city) => (
                <NativeSelectOptGroup key={city} label={tCities(city)}>
                  {AREAS.filter((each) => each.city === city).map((each) => (
                    <NativeSelectOption key={each.id} value={each.id}>
                      {tAreas(each.id)}
                    </NativeSelectOption>
                  ))}
                </NativeSelectOptGroup>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-2">
            <FieldLabel htmlFor="estimate-spaces">{t('spaces')}</FieldLabel>
            <NativeSelect
              id="estimate-spaces"
              name="spaces"
              defaultValue={String(spaces)}
              className="min-w-24"
            >
              {SPACE_CHOICES.map((count) => (
                <NativeSelectOption key={count} value={String(count)}>
                  {format.number(count)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <Button type="submit">{t('submit')}</Button>
        </form>

        {missingArea ? (
          <section
            id="estimate"
            tabIndex={-1}
            aria-labelledby="estimate-pick-area"
            className="rounded-lg border p-4 outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            <p id="estimate-pick-area">{t('pickArea')}</p>
          </section>
        ) : null}
        {area && estimate !== undefined ? (
          // Focusable, so arriving at `#estimate` after the form puts the reader at the answer.
          <section
            id="estimate"
            tabIndex={-1}
            aria-labelledby="estimate-heading"
            className="grid gap-3 rounded-lg border p-4 outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            <Sub id="estimate-heading" className="text-sm font-medium text-muted-foreground">
              {t('resultHeading', { area: tAreas(area), spaces })}
            </Sub>
            {estimate === 'unavailable' ? (
              <p>{t('unavailable')}</p>
            ) : estimate === null ? (
              <p>{t('none', { area: tAreas(area) })}</p>
            ) : (
              <>
                <p className="text-3xl font-semibold tracking-tight">
                  {t('result', {
                    // Whole euros: the figure is rounded to them, and cents would claim a precision it lacks.
                    amount: format.number(estimateMonthlyMinor(estimate, spaces) / 100, {
                      style: 'currency',
                      currency: estimate.hourlyRate.currency,
                      minimumFractionDigits: 0,
                      maximumFractionDigits: 0,
                    }),
                  })}
                </p>
                <p className="text-sm">
                  {t('basisArea', { area: tAreas(area), days: estimate.windowDays })}
                </p>
                <ul className="grid list-disc gap-1 ps-5 text-sm">
                  <li>
                    {t('booked', {
                      hours: Math.round(estimate.bookedMinutesPerDay / 6) / 10,
                    })}
                  </li>
                  <li>
                    {t('rate', {
                      rate: money(estimate.hourlyRate.amountMinor, estimate.hourlyRate.currency),
                    })}
                  </li>
                  <li>
                    {t('commission', {
                      percent: format.number(estimate.commissionBps / 10_000, {
                        style: 'percent',
                        maximumFractionDigits: 1,
                      }),
                    })}
                  </li>
                </ul>
                <p className="text-sm text-muted-foreground">{t('caveat')}</p>
              </>
            )}
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}
