'use client';

import { extendMyStay, type ExtensionOption } from '@parkfairy/api-client';
import { Button } from '@parkfairy/ui/components/button';
import { Label } from '@parkfairy/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@parkfairy/ui/components/radio-group';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';

import { FormError } from '@/components/form-error';
import { timeOptions } from '@/i18n/formats';
import { useRouter } from '@/i18n/navigation';
import { attempt, useBookingError } from '@/lib/booking-client';
import { WRAPPING_BUTTON } from '@/lib/wrapping-button';

/**
 * "Need more time?" on a stay under way (5A.5): the extra time on offer, what each costs, and why one is
 * not available. Choosing holds the time for the same space and takes the driver to that booking, where
 * the car is already known and paying goes on as for any hold. Only the minutes go to the server: it
 * finds the stay this carries on from.
 */
export function ExtendStay({
  id,
  start,
  options,
  holdMinutes,
  timeZone,
}: {
  id: string;
  /** Where the stay ends now, and so where the extra time begins. */
  start: string;
  options: ExtensionOption[];
  holdMinutes: number;
  /** The listing's zone, which the stay's own times on this page are read in. */
  timeZone: string;
}) {
  const t = useTranslations('Booking');
  const locale = useLocale();
  const format = useFormatter();
  const bookingError = useBookingError();
  const router = useRouter();
  const first = options.find((option) => !option.unavailable);
  const [picked, setPicked] = useState(first ? String(first.minutes) : '');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const day = (instant: string) =>
    format.dateTime(new Date(instant), {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
  // A time on the day the stay ends; the weekday too when the extra time runs past midnight.
  const clock = (instant: string) =>
    format.dateTime(new Date(instant), {
      ...timeOptions(locale),
      ...(day(instant) === day(start) ? {} : { weekday: 'short' }),
      timeZone,
    });
  const money = ({ amountMinor, currency }: ExtensionOption['total']) =>
    format.number(amountMinor / 100, { style: 'currency', currency });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || !picked) return;
    setSaving(true);
    setFailure(null);
    const outcome = await attempt(() =>
      extendMyStay({ path: { id }, body: { minutes: Number(picked) } }),
    );
    if (outcome.ok) {
      router.push(`/bookings/${outcome.data.id}`);
      return;
    }
    setSaving(false);
    // "Choose another space" is no advice for an extension, which is always the same space.
    setFailure(
      outcome.failure.code === 'SPACE_TAKEN' ? t('extendTakenNow') : bookingError(outcome.failure),
    );
    // The times on offer may have changed (or the stay is extended already): read them again, so the
    // one refused shows why, and the alert stays where the button is.
    router.refresh();
  }

  return (
    <section aria-labelledby="extend-heading" className="grid gap-3">
      <h2 id="extend-heading" className="text-xl font-semibold">
        {t('extendHeading')}
      </h2>
      <p id="extend-lead" className="max-w-prose text-muted-foreground">
        {t('extendLead', { end: clock(start) })}
      </p>
      {first ? (
        <form onSubmit={(event) => void submit(event)} className="grid gap-4">
          <RadioGroup
            value={picked}
            onValueChange={setPicked}
            aria-labelledby="extend-heading"
            aria-describedby="extend-lead"
            className="grid gap-2 sm:grid-cols-2"
          >
            {options.map((option) => {
              const reason = option.unavailable;
              return (
                <div
                  key={option.minutes}
                  className="flex items-start gap-3 rounded-lg border px-3 py-2 has-[[data-state=checked]]:border-primary has-[:disabled]:text-muted-foreground"
                >
                  <RadioGroupItem
                    id={`extend-${option.minutes}`}
                    value={String(option.minutes)}
                    disabled={reason !== null}
                    className="mt-1"
                  />
                  {/* The price and any reason in the name itself, and the whole text a target. */}
                  <Label
                    htmlFor={`extend-${option.minutes}`}
                    className="grid min-w-0 gap-1 font-normal leading-snug"
                  >
                    <span className="font-medium">
                      {t('extendUntil', { time: clock(option.end) })}
                    </span>
                    {/* Spaces in the name, which the spans alone don't give everywhere. */}{' '}
                    <span className="text-sm">
                      {t('extendOption', { minutes: option.minutes, price: money(option.total) })}
                    </span>{' '}
                    {reason ? (
                      <span className="text-sm">
                        {t(reason === 'taken' ? 'extendTaken' : 'extendClosed')}
                      </span>
                    ) : null}
                  </Label>
                </div>
              );
            })}
          </RadioGroup>
          <div className="grid gap-2">
            <FormError message={failure} />
            {/* Said as it begins: a changed label on a focused button is not always read out. */}
            <p role="status" className="sr-only">
              {saving ? t('extending') : ''}
            </p>
            <div>
              <Button
                type="submit"
                className={WRAPPING_BUTTON}
                aria-disabled={saving || undefined}
                aria-describedby="extend-hint"
              >
                {saving ? t('extending') : t('extendAction')}
              </Button>
            </div>
            <p id="extend-hint" className="text-sm text-muted-foreground">
              {t('extendHint', { minutes: holdMinutes })}
            </p>
          </div>
        </form>
      ) : (
        <p>{t('extendNone')}</p>
      )}
    </section>
  );
}
