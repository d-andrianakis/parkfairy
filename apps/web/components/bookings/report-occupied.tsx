'use client';

import { reportMySpaceOccupied } from '@parkfairy/api-client';
import { Button } from '@parkfairy/ui/components/button';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import { FormError } from '@/components/form-error';
import { useRouter } from '@/i18n/navigation';
import { attempt, useBookingError } from '@/lib/booking-client';
import { WRAPPING_BUTTON } from '@/lib/wrapping-button';

/** Where the focus goes and shows, though it is no control: the question asked in its place. */
const FOCUS_TARGET =
  'rounded-sm outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50';

/** Answers a second press can't turn into a different one: said once, with nothing to retry. */
const CANNOT_RETRY = new Set([
  'OCCUPIED_OUT_OF_WINDOW',
  'OCCUPIED_REPORTED',
  'OCCUPIED_NEEDS_SUPPORT',
]);

/**
 * "Someone is in my space" (5A.4, #88). Two presses, in place, as cancelling is: the question says
 * what will happen (another space, or the whole price back) and takes the focus so it is read. Done,
 * the page comes back with what was done. "Not now" puts the focus back on the first button.
 */
export function ReportOccupied({
  id,
  total,
  minutes,
}: {
  id: string;
  total: { amountMinor: number; currency: string };
  minutes: number;
}) {
  const t = useTranslations('Booking');
  const format = useFormatter();
  const bookingError = useBookingError();
  const router = useRouter();
  const question = useRef<HTMLParagraphElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [returning, setReturning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A refusal that another press can't change: the confirm button goes, so there is no dead end.
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (asking) question.current?.focus();
    else if (returning) start.current?.focus();
  }, [asking, returning]);

  async function report() {
    if (saving) return;
    setSaving(true);
    setFailure(null);
    const outcome = await attempt(() => reportMySpaceOccupied({ path: { id } }));
    if (outcome.ok) {
      router.replace(`/bookings/${id}?done=occupied`);
      return;
    }
    setSaving(false);
    setBlocked(CANNOT_RETRY.has(outcome.failure.code ?? ''));
    setFailure(bookingError(outcome.failure));
  }

  if (!asking) {
    return (
      <div className="grid gap-2">
        <div>
          <Button
            ref={start}
            type="button"
            variant="outline"
            className={WRAPPING_BUTTON}
            aria-describedby="occupied-hint"
            onClick={() => setAsking(true)}
          >
            {t('occupiedStart')}
          </Button>
        </div>
        <p id="occupied-hint" className="text-sm text-muted-foreground">
          {t('occupiedHint', { minutes })}
        </p>
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <FormError message={failure} />
      <p ref={question} tabIndex={-1} className={FOCUS_TARGET}>
        {t('occupiedQuestion', {
          refund: format.number(total.amountMinor / 100, {
            style: 'currency',
            currency: total.currency,
          }),
        })}
      </p>
      {/* Said as it begins: a changed label on a focused button is not always read out. */}
      <p role="status" className="sr-only">
        {saving ? t('occupiedSending') : ''}
      </p>
      <div className="flex flex-wrap gap-2">
        {blocked ? null : (
          <Button
            type="button"
            className={WRAPPING_BUTTON}
            aria-disabled={saving || undefined}
            onClick={() => void report()}
          >
            {saving ? t('occupiedSending') : t('occupiedConfirm')}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className={WRAPPING_BUTTON}
          onClick={() => {
            setAsking(false);
            setReturning(true);
          }}
        >
          {t('occupiedBack')}
        </Button>
      </div>
    </div>
  );
}
