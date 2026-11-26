'use client';

// First: zod must be configured before any schema (in @parkfairy/contracts) is built.
import '@/lib/zod-jitless';

import {
  addSpaceBlock,
  addSpaceCalendarImport,
  createSpaceCalendarFeed,
  removeSpaceBlock,
  removeSpaceCalendarFeed,
  removeSpaceCalendarImport,
  syncSpaceCalendarImport,
} from '@parkfairy/api-client';
import {
  CALENDAR_SYNC_LIMITS,
  CalendarImportInputSchema,
  type Locale,
  SpaceBlockInputSchema,
} from '@parkfairy/contracts';
import { Button } from '@parkfairy/ui/components/button';
import { FieldGroup } from '@parkfairy/ui/components/field';
import { Input } from '@parkfairy/ui/components/input';
import { Copy, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { FormError } from '@/components/form-error';
import { FormField } from '@/components/form-field';
import { useAnnouncer } from '@/components/use-announcer';
import { useInvalidSubmitStatus } from '@/components/use-invalid-submit-status';
import { useRouter } from '@/i18n/navigation';
import { attempt, type OwnerFailure, useOwnerError } from '@/lib/owner-client';
import { calendarSyncHref } from '@/lib/owner-href';
import { TIME_OPTIONS } from '@/lib/search';
import { useValidationMessage } from '@/lib/use-validation-message';
import { WRAPPING_BUTTON } from '@/lib/wrapping-button';

import { BookingsLink } from './bookings-link';
import { SelectField, SelectOption, useOptionalLabel } from './fields';
import { useFocusAfterRender } from './navigation';

interface SpaceRef {
  listingId: string;
  spaceId: string;
}

type Errors = Partial<Record<'startDate' | 'startTime' | 'endDate' | 'endTime' | 'note', string>>;

/**
 * Makes the space unavailable for a while (5A.7): the times on the listing's clock, which the server
 * turns into instants. A refusal over bookings (#27) shows the way to them.
 */
export function AddBlockForm({ listingId, spaceId, today }: SpaceRef & { today: string }) {
  const t = useTranslations('Owner.calendarSync');
  const message = useValidationMessage();
  const ownerError = useOwnerError();
  const optional = useOptionalLabel();
  const invalid = useInvalidSubmitStatus();
  const router = useRouter();
  const { announce, region } = useAnnouncer();
  const focusAfter = useFocusAfterRender();
  const [values, setValues] = useState({
    startDate: today,
    startTime: '09:00',
    endDate: today,
    endTime: '18:00',
    note: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<OwnerFailure | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (change: Partial<typeof values>) => setValues((now) => ({ ...now, ...change }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setFailure(null);
    const parsed = SpaceBlockInputSchema.safeParse({
      ...values,
      note: values.note.trim() || null,
    });
    if (!parsed.success) {
      const found: Errors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof Errors;
        found[field] ??= message(issue.message);
      }
      setErrors(found);
      const first = (['startDate', 'startTime', 'endDate', 'endTime', 'note'] as const).find(
        (field) => found[field],
      );
      invalid.report(Object.values(found).filter(Boolean).length);
      if (first) focusAfter(`block-${first}`);
      return;
    }
    setErrors({});
    invalid.clear();
    setSaving(true);
    const outcome = await attempt(() =>
      addSpaceBlock({ path: { id: listingId, spaceId }, body: parsed.data }),
    );
    setSaving(false);
    if (!outcome.ok) {
      setFailure(outcome.failure);
      return;
    }
    set({ note: '' });
    announce(t('added'));
    router.refresh();
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="grid gap-4">
      {invalid.region}
      {region}
      <FieldGroup>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField
            id="block-startDate"
            label={t('startDate')}
            type="date"
            min={today}
            required
            value={values.startDate}
            error={errors.startDate}
            onChange={(event) => {
              const startDate = event.target.value;
              // One day is the usual case: the end follows until it's set past it.
              set({
                startDate,
                endDate: values.endDate < startDate ? startDate : values.endDate,
              });
            }}
          />
          <SelectField
            id="block-startTime"
            label={t('startTime')}
            value={values.startTime}
            error={errors.startTime}
            onChange={(event) => set({ startTime: event.target.value })}
          >
            {TIME_OPTIONS.map((time) => (
              <SelectOption key={time} value={time}>
                {time}
              </SelectOption>
            ))}
          </SelectField>
          <FormField
            id="block-endDate"
            label={t('endDate')}
            type="date"
            min={values.startDate || today}
            required
            value={values.endDate}
            error={errors.endDate}
            onChange={(event) => set({ endDate: event.target.value })}
          />
          <SelectField
            id="block-endTime"
            label={t('endTime')}
            value={values.endTime}
            error={errors.endTime}
            onChange={(event) => set({ endTime: event.target.value })}
          >
            {TIME_OPTIONS.map((time) => (
              <SelectOption key={time} value={time}>
                {time}
              </SelectOption>
            ))}
          </SelectField>
        </div>
        <FormField
          id="block-note"
          label={optional(t('note'))}
          hint={t('noteHint')}
          maxLength={CALENDAR_SYNC_LIMITS.noteLength}
          value={values.note}
          error={errors.note}
          onChange={(event) => set({ note: event.target.value })}
        />
        <FormError message={failure ? ownerError(failure) : null}>
          {failure?.code === 'SPACE_BOOKED' ? <BookingsLink id={listingId} /> : null}
        </FormError>
        <div>
          <Button type="submit" className={WRAPPING_BUTTON} aria-disabled={saving || undefined}>
            {saving ? t('adding') : t('add')}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}

/**
 * Removes one of the owner's blocks. The page comes back without it and with a notice at its top,
 * which takes the focus and says what went (`?removedBlock=`, keyed by the block).
 */
export function RemoveBlockButton({
  listingId,
  spaceId,
  blockId,
  when,
}: SpaceRef & { blockId: string; when: string }) {
  const t = useTranslations('Owner.calendarSync');
  const ownerError = useOwnerError();
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function remove() {
    if (saving) return;
    setSaving(true);
    setFailure(null);
    const outcome = await attempt(() =>
      removeSpaceBlock({ path: { id: listingId, spaceId, blockId } }),
    );
    if (outcome.ok || outcome.failure.code === 'BLOCK_NOT_FOUND') {
      router.replace({
        pathname: calendarSyncHref(listingId),
        query: { space: spaceId, removedBlock: blockId },
      });
      return;
    }
    setSaving(false);
    setFailure(ownerError(outcome.failure));
  }

  return (
    <div className="grid gap-1">
      <div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={WRAPPING_BUTTON}
          aria-disabled={saving || undefined}
          onClick={() => void remove()}
        >
          <Trash2 aria-hidden />
          {saving ? t('removing') : t('removeBlock', { when })}
        </Button>
      </div>
      <FormError message={failure} />
    </div>
  );
}

/**
 * The space's feed for this person: make an address (shown once, with a copy button), make a new
 * one (the old stops), or stop sharing.
 */
export function FeedPanel({ listingId, spaceId, shared }: SpaceRef & { shared: boolean }) {
  const t = useTranslations('Owner.calendarSync');
  const locale = useLocale() as Locale;
  const ownerError = useOwnerError();
  const router = useRouter();
  const { announce, region } = useAnnouncer();
  const focusAfter = useFocusAfterRender();
  const field = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<'make' | 'stop' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const stopped = useRef(false);

  // "Stop sharing" goes with the refresh that says it stopped: the focus goes to the button left.
  useEffect(() => {
    if (!shared && stopped.current) {
      stopped.current = false;
      document.getElementById('feed-make')?.focus();
    }
  }, [shared]);

  async function make() {
    if (busy) return;
    setBusy('make');
    setFailure(null);
    const outcome = await attempt(() =>
      createSpaceCalendarFeed({ path: { id: listingId, spaceId }, body: { locale } }),
    );
    setBusy(null);
    if (!outcome.ok) {
      setFailure(ownerError(outcome.failure));
      return;
    }
    setUrl(outcome.data.url);
    router.refresh();
    // The address is what the owner came for: the focus goes to it once drawn, read with its hint.
    focusAfter('feed-url');
  }

  async function stop() {
    if (busy) return;
    setBusy('stop');
    setFailure(null);
    const outcome = await attempt(() =>
      removeSpaceCalendarFeed({ path: { id: listingId, spaceId } }),
    );
    setBusy(null);
    if (!outcome.ok) {
      setFailure(ownerError(outcome.failure));
      return;
    }
    setUrl(null);
    stopped.current = true;
    announce(t('stopped'));
    router.refresh();
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      announce(t('copied'));
    } catch {
      // No clipboard (an insecure context, a refusal): the address is selected to copy by hand.
      field.current?.focus();
      field.current?.select();
      announce(t('copyFailed'));
    }
  }

  return (
    <div className="grid gap-3">
      {region}
      {url ? (
        <div className="grid gap-2">
          <label htmlFor="feed-url" className="text-sm font-medium">
            {t('feedUrlLabel')}
          </label>
          <Input
            ref={field}
            id="feed-url"
            readOnly
            value={url}
            aria-describedby="feed-url-hint"
            onFocus={(event) => event.currentTarget.select()}
            className="font-mono text-xs"
          />
          <p id="feed-url-hint" className="text-sm text-muted-foreground">
            {t('feedUrlHint')}
          </p>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={WRAPPING_BUTTON}
              onClick={() => void copy()}
            >
              <Copy aria-hidden />
              {t('copy')}
            </Button>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          id="feed-make"
          type="button"
          variant={shared ? 'outline' : 'default'}
          className={WRAPPING_BUTTON}
          aria-disabled={busy !== null || undefined}
          aria-describedby={shared ? 'feed-remake-hint' : undefined}
          onClick={() => void make()}
        >
          {busy === 'make' ? t('making') : shared ? t('remakeFeed') : t('makeFeed')}
        </Button>
        {shared ? (
          <Button
            type="button"
            variant="ghost"
            className={WRAPPING_BUTTON}
            aria-disabled={busy !== null || undefined}
            aria-describedby="feed-stop-hint"
            onClick={() => void stop()}
          >
            {busy === 'stop' ? t('stopping') : t('stopFeed')}
          </Button>
        ) : null}
      </div>
      {shared ? (
        <>
          <p id="feed-remake-hint" className="text-sm text-muted-foreground">
            {t('remakeHint')}
          </p>
          <p id="feed-stop-hint" className="text-sm text-muted-foreground">
            {t('stopHint')}
          </p>
        </>
      ) : null}
      <FormError message={failure} />
    </div>
  );
}

/**
 * Brings another site's calendar in for the space. At the limit (`full`) it says so in place of the
 * field, still mounted: the add that reached the limit keeps its message, and the focus goes to why
 * the field went.
 */
export function AddImportForm({ listingId, spaceId, full }: SpaceRef & { full: boolean }) {
  const t = useTranslations('Owner.calendarSync');
  const message = useValidationMessage();
  const ownerError = useOwnerError();
  const invalid = useInvalidSubmitStatus();
  const router = useRouter();
  const { announce, region } = useAnnouncer();
  const focusAfter = useFocusAfterRender();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const wasFull = useRef(full);
  const errorsT = useTranslations('Owner.errors');

  useEffect(() => {
    if (full && !wasFull.current) document.getElementById('import-limit')?.focus();
    wasFull.current = full;
  }, [full]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setFailure(null);
    const parsed = CalendarImportInputSchema.safeParse({ url });
    if (!parsed.success) {
      setError(message(parsed.error.issues[0]?.message ?? 'calendarUrlInvalid') ?? undefined);
      invalid.report(1);
      focusAfter('import-url');
      return;
    }
    setError(undefined);
    invalid.clear();
    setSaving(true);
    const outcome = await attempt(() =>
      addSpaceCalendarImport({ path: { id: listingId, spaceId }, body: parsed.data }),
    );
    setSaving(false);
    if (!outcome.ok) {
      setFailure(ownerError(outcome.failure));
      return;
    }
    setUrl('');
    announce(t('importAdded'));
    router.refresh();
  }

  // One wrapper for both: the regions stay put, so what the last add said is still said.
  return (
    <div className="grid gap-3">
      {invalid.region}
      {region}
      {full ? (
        <p
          id="import-limit"
          tabIndex={-1}
          className="rounded-sm text-sm text-muted-foreground outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {errorsT('IMPORT_LIMIT')}
        </p>
      ) : (
        <form noValidate onSubmit={(event) => void submit(event)} className="grid gap-3">
          <FormField
            id="import-url"
            label={t('importUrl')}
            hint={t('importUrlHint')}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={CALENDAR_SYNC_LIMITS.urlLength}
            value={url}
            error={error}
            onChange={(event) => setUrl(event.target.value)}
          />
          <FormError message={failure} />
          <div>
            <Button type="submit" className={WRAPPING_BUTTON} aria-disabled={saving || undefined}>
              {saving ? t('importAdding') : t('importAdd')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** "Check now" and "Remove" for one imported calendar. */
export function ImportActions({
  listingId,
  spaceId,
  importId,
  host,
}: SpaceRef & { importId: string; host: string }) {
  const t = useTranslations('Owner.calendarSync');
  const ownerError = useOwnerError();
  const router = useRouter();
  const { announce, region } = useAnnouncer();
  const [busy, setBusy] = useState<'sync' | 'remove' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function sync() {
    if (busy) return;
    setBusy('sync');
    setFailure(null);
    const outcome = await attempt(() =>
      syncSpaceCalendarImport({ path: { id: listingId, spaceId, importId } }),
    );
    setBusy(null);
    if (!outcome.ok) {
      setFailure(ownerError(outcome.failure));
      return;
    }
    announce(t('syncAsked'));
    router.refresh();
  }

  async function remove() {
    if (busy) return;
    setBusy('remove');
    setFailure(null);
    const outcome = await attempt(() =>
      removeSpaceCalendarImport({ path: { id: listingId, spaceId, importId } }),
    );
    if (outcome.ok || outcome.failure.code === 'IMPORT_NOT_FOUND') {
      router.replace({
        pathname: calendarSyncHref(listingId),
        query: { space: spaceId, removedImport: importId },
      });
      return;
    }
    setBusy(null);
    setFailure(ownerError(outcome.failure));
  }

  return (
    <div className="grid gap-2">
      {region}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={WRAPPING_BUTTON}
          aria-disabled={busy !== null || undefined}
          onClick={() => void sync()}
        >
          {busy === 'sync' ? t('syncing') : t('syncNow', { host })}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={WRAPPING_BUTTON}
          aria-disabled={busy !== null || undefined}
          onClick={() => void remove()}
        >
          <Trash2 aria-hidden />
          {busy === 'remove' ? t('removing') : t('removeImport', { host })}
        </Button>
      </div>
      <FormError message={failure} />
    </div>
  );
}
