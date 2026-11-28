'use client';

import { saveListingBookingMode } from '@parkfairy/api-client';
import type { BookingMode } from '@parkfairy/contracts';
import { REQUEST_ANSWER_HOURS } from '@parkfairy/contracts/request-rules';
import { Button } from '@parkfairy/ui/components/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { FormError } from '@/components/form-error';
import { useRouter } from '@/i18n/navigation';
import { attempt, useOwnerError } from '@/lib/owner-client';
import { WRAPPING_BUTTON } from '@/lib/wrapping-button';

import { ChoiceField } from './fields';

/**
 * How the listing takes bookings (5A.8, #94): at once, or on the owners' answer within a day. Owners
 * and co-owners switch it at any status, with no review; a booking already held keeps the way it was
 * made. Saved on a press, and said in a status region beside the button, where the focus stays.
 */
export function BookingModeForm({ listingId, mode }: { listingId: string; mode: BookingMode }) {
  const t = useTranslations('Owner.bookingMode');
  const ownerError = useOwnerError();
  const router = useRouter();
  const [value, setValue] = useState<BookingMode>(mode);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaid('');
    setFailure(null);
    const outcome = await attempt(() =>
      saveListingBookingMode({ path: { id: listingId }, body: { mode: value } }),
    );
    setSaving(false);
    if (outcome.ok) {
      setSaid(t('saved', { mode: value }));
      // The requests section below shows or goes with the mode.
      router.refresh();
    } else {
      setFailure(ownerError(outcome.failure));
    }
  }

  return (
    <form noValidate onSubmit={(event) => void save(event)} className="grid gap-4">
      <ChoiceField<BookingMode>
        id="booking-mode"
        legend={t('legend')}
        value={value}
        onChange={(next) => {
          setValue(next);
          setSaid('');
        }}
        choices={[
          { value: 'instant', label: t('instant'), description: t('instantHint') },
          {
            value: 'request',
            label: t('request'),
            description: t('requestHint', { hours: REQUEST_ANSWER_HOURS }),
          },
        ]}
      />
      <FormError message={failure} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className={WRAPPING_BUTTON} aria-disabled={saving || undefined}>
          {saving ? t('saving') : t('save')}
        </Button>
        {/* In the tree while empty (empty:sr-only, not hidden): a region that appears with its words
            is often not read. */}
        <p role="status" className="text-sm text-muted-foreground empty:sr-only">
          {said}
        </p>
      </div>
    </form>
  );
}
