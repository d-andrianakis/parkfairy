'use client';

import { acceptRequest, declineRequest } from '@parkfairy/api-client';
// The zod-free subpath: the barrel would ship zod and every schema to this page (performance 5A.8).
import { DECLINE_REASONS, type DeclineReason } from '@parkfairy/contracts/request-rules';
import { Button } from '@parkfairy/ui/components/button';
import { Label } from '@parkfairy/ui/components/label';
import { NativeSelect, NativeSelectOption } from '@parkfairy/ui/components/native-select';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import { FormError } from '@/components/form-error';
import { useRouter } from '@/i18n/navigation';
import { attempt, useOwnerError } from '@/lib/owner-client';
import { ownerBookingsHref } from '@/lib/owner-href';
import { WRAPPING_BUTTON } from '@/lib/wrapping-button';

import { useFocusAfterRender } from './navigation';

/**
 * Accepting or declining one request (5A.8, #95). Accepting charges the driver and confirms the
 * booking: one press, as it is what the owner was asked to do. Declining asks for one of the set
 * reasons (#96) in place, the reason's field taking the focus; "Back" returns it to the button.
 * Done either way, the page comes back without the card (`?answered=`), and its notice takes the
 * focus and says what was done.
 */
export function RequestAnswer({
  listingId,
  bookingId,
  reference,
}: {
  listingId: string;
  bookingId: string;
  reference: string;
}) {
  const t = useTranslations('Owner.requests');
  const router = useRouter();
  const ownerError = useOwnerError();
  const focusAfter = useFocusAfterRender();
  const reasonRef = useRef<HTMLSelectElement>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState<DeclineReason | ''>('');
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const declineButton = `decline-${bookingId}`;
  const reasonId = `decline-reason-${bookingId}`;

  useEffect(() => {
    if (declining) reasonRef.current?.focus();
  }, [declining]);

  const back = (outcome: 'accepted' | 'declined') =>
    router.replace({
      pathname: ownerBookingsHref(listingId),
      query: { answered: reference, outcome },
    });

  async function accept() {
    if (busy) return;
    setBusy('accept');
    setFailure(null);
    const outcome = await attempt(() => acceptRequest({ path: { id: listingId, bookingId } }));
    if (outcome.ok) {
      back('accepted');
      return;
    }
    setBusy(null);
    setFailure(ownerError(outcome.failure));
  }

  async function decline(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!reason) {
      setMissing(true);
      reasonRef.current?.focus();
      return;
    }
    setBusy('decline');
    setFailure(null);
    const outcome = await attempt(() =>
      declineRequest({ path: { id: listingId, bookingId }, body: { reason } }),
    );
    if (outcome.ok) {
      back('declined');
      return;
    }
    setBusy(null);
    setFailure(ownerError(outcome.failure));
  }

  if (declining) {
    return (
      <form noValidate onSubmit={(event) => void decline(event)} className="grid gap-3">
        <FormError message={failure} />
        <div className="grid gap-1.5" data-invalid={missing || undefined}>
          <Label htmlFor={reasonId}>{t('reasonLabel', { reference })}</Label>
          <NativeSelect
            ref={reasonRef}
            id={reasonId}
            value={reason}
            aria-invalid={missing || undefined}
            aria-describedby={missing ? `${reasonId}-hint ${reasonId}-error` : `${reasonId}-hint`}
            onChange={(event) => {
              setReason(event.target.value as DeclineReason | '');
              setMissing(false);
            }}
          >
            <NativeSelectOption value="">{t('reasonPick')}</NativeSelectOption>
            {DECLINE_REASONS.map((option) => (
              <NativeSelectOption key={option} value={option}>
                {t(`reasons.${option}`)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <p id={`${reasonId}-hint`} className="text-sm text-muted-foreground">
            {t('reasonHint')}
          </p>
          {missing ? (
            <p id={`${reasonId}-error`} className="text-sm text-destructive">
              {t('reasonMissing')}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            variant="destructive"
            size="sm"
            className={WRAPPING_BUTTON}
            aria-disabled={busy !== null || undefined}
          >
            {busy === 'decline' ? t('declining') : t('declineConfirm', { reference })}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={WRAPPING_BUTTON}
            aria-disabled={busy !== null || undefined}
            onClick={() => {
              if (busy) return;
              setDeclining(false);
              setMissing(false);
              focusAfter(declineButton);
            }}
          >
            {t('back', { reference })}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="grid gap-2">
      <FormError message={failure} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          className={WRAPPING_BUTTON}
          aria-disabled={busy !== null || undefined}
          onClick={() => void accept()}
        >
          {busy === 'accept' ? t('accepting') : t('accept', { reference })}
        </Button>
        <Button
          id={declineButton}
          type="button"
          variant="outline"
          size="sm"
          className={WRAPPING_BUTTON}
          aria-disabled={busy !== null || undefined}
          onClick={() => {
            if (busy) return;
            setFailure(null);
            setDeclining(true);
          }}
        >
          {t('decline', { reference })}
        </Button>
      </div>
    </div>
  );
}
