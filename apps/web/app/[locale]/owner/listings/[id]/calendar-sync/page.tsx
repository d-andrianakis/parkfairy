import {
  CALENDAR_IMPORT_EVERY_MINUTES,
  CALENDAR_SYNC_LIMITS,
  zonedParts,
} from '@parkfairy/contracts';
import { Alert, AlertDescription } from '@parkfairy/ui/components/alert';
import { Badge } from '@parkfairy/ui/components/badge';
import { Button } from '@parkfairy/ui/components/button';
import { ArrowLeft, CircleAlert, CircleCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';

import { FocusHeading } from '@/components/focus-heading';
import { SelectField, SelectOption } from '@/components/owner/fields';
import {
  AddBlockForm,
  AddImportForm,
  FeedPanel,
  ImportActions,
  RemoveBlockButton,
} from '@/components/owner/space-calendar';
import { PlaceWords } from '@/components/parking/place-words';
import { timeOptions } from '@/i18n/formats';
import { Link } from '@/i18n/navigation';
import { localeFromParams } from '@/i18n/params';
import { loadSpaceCalendar } from '@/lib/owner.server';
import { calendarSyncHref } from '@/lib/owner-href';
import { requireSession } from '@/lib/session';

interface CalendarSyncPageProps {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (value: unknown) =>
  typeof value === 'string' && UUID.test(value) ? value : undefined;
const LINK = 'text-primary underline underline-offset-4 hover:decoration-2';

/** The zone's name in the page's language ("Eastern European Time"), or its id if Intl has none. */
function zoneNameOf(locale: string, timeZone: string): string {
  const part = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'longGeneric' })
    .formatToParts(new Date())
    .find((one) => one.type === 'timeZoneName');
  return part?.value ?? timeZone;
}

/** Named for the listing, so an owner with several open in tabs can tell them apart. */
export async function generateMetadata({
  params,
  searchParams,
}: CalendarSyncPageProps): Promise<Metadata> {
  const locale = await localeFromParams(params);
  const { id } = await params;
  const t = await getTranslations({ locale, namespace: 'Owner.calendarSync' });
  // The same request as the page's: `loadSpaceCalendar` is cached for the render.
  const listing = await loadSpaceCalendar(id, idOf((await searchParams).space));
  const name = typeof listing === 'object' ? listing.name : null;
  return { title: name ? t('metaTitle', { name }) : t('title') };
}

/**
 * A listing's space calendars (5A.7), one space at a time (a garage has hundreds): when it isn't
 * available, its private feed, and other sites' calendars brought in for it. Open whatever the
 * listing's status, and to managers too (#69), as closures are.
 */
export default async function CalendarSyncPage({ params, searchParams }: CalendarSyncPageProps) {
  const locale = await localeFromParams(params);
  const { id } = await params;
  const query = await searchParams;
  await requireSession(calendarSyncHref(id));
  const listing = await loadSpaceCalendar(id, idOf(query.space));
  if (listing === 'not-found') notFound();
  const t = await getTranslations({ locale, namespace: 'Owner' });

  if (listing === 'unavailable') {
    return (
      <div className="mx-auto grid max-w-xl gap-4 px-4 py-16">
        <h1 className="text-3xl font-semibold tracking-tight">{t('calendarSync.title')}</h1>
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertDescription>{t('errors.generic')}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const format = await getFormatter({ locale });
  const { timeZone, contentLocale, space } = listing;
  // A day as "22 Nov 2026", a time on the 24-hour clock in Greek (`timeOptions`), the listing's zone.
  const dayOptions = { day: 'numeric', month: 'short', year: 'numeric', timeZone } as const;
  const at = (instant: string) =>
    format.dateTime(new Date(instant), { ...dayOptions, ...timeOptions(locale) });
  // "from … to …" in words, not a dash a screen reader may skip; the day once when it is one day.
  const when = (start: string, end: string) => {
    const [from, to] = [new Date(start), new Date(end)];
    const time = (instant: Date) => format.dateTime(instant, { ...timeOptions(locale), timeZone });
    return zonedParts(from, timeZone).date === zonedParts(to, timeZone).date
      ? t('calendarSync.rangeSameDay', {
          date: format.dateTime(from, dayOptions),
          from: time(from),
          to: time(to),
        })
      : t('calendarSync.range', { start: at(start), end: at(end) });
  };
  const today = zonedParts(new Date(), timeZone).date;
  const removedBlock = idOf(query.removedBlock);
  const removedImport = idOf(query.removedImport);
  const nameLang = listing.name ? contentLocale : undefined;

  return (
    <div className="mx-auto grid w-full max-w-3xl content-start gap-8 px-4 py-10">
      <Link href="/owner" className={`flex w-fit items-center gap-1 text-sm ${LINK}`}>
        <ArrowLeft aria-hidden className="size-4" />
        {t('step.back')}
      </Link>
      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground" lang={nameLang}>
          {listing.name ? (
            <PlaceWords text={listing.name} lang={contentLocale} />
          ) : (
            t('dashboard.untitled')
          )}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">{t('calendarSync.title')}</h1>
        <p className="text-muted-foreground">{t('calendarSync.lead')}</p>
        <p className="text-muted-foreground">{t('calendarSync.anyTime')}</p>
        <p className="text-sm text-muted-foreground">
          {t.rich('calendarSync.zone', {
            zoneName: zoneNameOf(locale, timeZone),
            // The zone's id is a code, not words of either language.
            zone: () => (
              <span lang="en" translate="no">
                {timeZone}
              </span>
            ),
          })}
        </p>
      </div>

      {removedBlock || removedImport ? (
        // What replaced the row the owner pressed in: it takes the focus, and says it. Keyed by what
        // went, so a second removal is said too.
        <Alert key={removedBlock ?? removedImport} role={undefined}>
          <CircleCheck aria-hidden />
          <div className="col-start-2">
            <FocusHeading>
              {removedBlock ? t('calendarSync.blockRemoved') : t('calendarSync.importRemoved')}
            </FocusHeading>
          </div>
        </Alert>
      ) : null}

      {listing.spaces.length > 1 && space ? (
        // A GET form: works before hydration, and the space is in the address to come back to.
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div className="min-w-48">
            <SelectField
              id="calendar-space"
              name="space"
              label={t('calendarSync.spaceLabel')}
              defaultValue={space.id}
            >
              {/* Each label in the owner's language; the field's own label in the page's. */}
              {listing.spaces.map((one) => (
                <SelectOption key={one.id} value={one.id} lang={contentLocale}>
                  {one.label}
                </SelectOption>
              ))}
            </SelectField>
          </div>
          <Button type="submit" variant="outline">
            {t('calendarSync.show')}
          </Button>
        </form>
      ) : null}

      {space ? (
        <>
          <h2 className="text-2xl font-semibold tracking-tight">
            {/* The owner's name for the space, read in the language they wrote it in. */}
            {t.rich('calendarSync.spaceHeading', {
              label: () => <span lang={contentLocale}>{space.label}</span>,
            })}
          </h2>

          <section aria-labelledby="blocks-heading" className="grid gap-4">
            <h3 id="blocks-heading" className="text-xl font-semibold">
              {t('calendarSync.blocksHeading')}
            </h3>
            {space.blocks.length === 0 ? (
              <p>{t('calendarSync.blocksEmpty')}</p>
            ) : (
              <ul className="grid gap-3">
                {space.blocks.map((block) => {
                  const range = when(block.start, block.end);
                  const host = space.imports.find((one) => one.id === block.importId)?.host;
                  return (
                    <li key={block.id} className="grid gap-2 rounded-lg border p-3">
                      <p className="font-medium">{range}</p>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <Badge
                          variant="secondary"
                          className="max-w-full overflow-visible whitespace-normal [overflow-wrap:anywhere]"
                        >
                          {block.source === 'import' && host
                            ? t('calendarSync.fromImport', { host })
                            : t('calendarSync.ownBlock')}
                        </Badge>
                        {block.note ? (
                          // The team's own words, of no known language: Greek runs marked.
                          <bdi className="text-muted-foreground">
                            <PlaceWords text={block.note} lang={locale} />
                          </bdi>
                        ) : null}
                      </div>
                      {block.source === 'owner' ? (
                        <RemoveBlockButton
                          listingId={listing.id}
                          spaceId={space.id}
                          blockId={block.id}
                          when={range}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {space.truncated ? (
              <p className="text-sm text-muted-foreground">
                {t('calendarSync.truncated', { count: space.blocks.length })}
              </p>
            ) : null}
            <h4 className="text-lg font-semibold">{t('calendarSync.addHeading')}</h4>
            <AddBlockForm listingId={listing.id} spaceId={space.id} today={today} />
          </section>

          <section aria-labelledby="feed-heading" className="grid gap-3">
            <h3 id="feed-heading" className="text-xl font-semibold">
              {t('calendarSync.feedHeading')}
            </h3>
            <p className="text-muted-foreground">{t('calendarSync.feedLead')}</p>
            {space.feed ? (
              <p className="text-sm">
                {t('calendarSync.feedMade', { date: at(space.feed.createdAt) })}{' '}
                {space.feed.lastFetchedAt
                  ? t('calendarSync.feedRead', { date: at(space.feed.lastFetchedAt) })
                  : t('calendarSync.feedNeverRead')}
              </p>
            ) : (
              <p className="text-sm">{t('calendarSync.feedNone')}</p>
            )}
            <FeedPanel listingId={listing.id} spaceId={space.id} shared={space.feed !== null} />
          </section>

          <section aria-labelledby="imports-heading" className="grid gap-3">
            <h3 id="imports-heading" className="text-xl font-semibold">
              {t('calendarSync.importHeading')}
            </h3>
            <p className="text-muted-foreground">
              {t('calendarSync.importLead', { minutes: CALENDAR_IMPORT_EVERY_MINUTES })}
            </p>
            <p className="text-sm text-muted-foreground">{t('calendarSync.importRepeat')}</p>
            {space.imports.length === 0 ? (
              <p>{t('calendarSync.importsEmpty')}</p>
            ) : (
              <ul className="grid gap-3">
                {space.imports.map((one) => (
                  <li key={one.id} className="grid gap-2 rounded-lg border p-3">
                    <h4 className="font-medium [overflow-wrap:anywhere]">
                      {t('calendarSync.importFrom', { host: one.host })}
                    </h4>
                    {one.syncedAt ? (
                      <p className="text-sm">
                        {t('calendarSync.importSynced', {
                          date: at(one.syncedAt),
                          count: one.events ?? 0,
                        })}
                      </p>
                    ) : one.problem ? null : (
                      <p className="text-sm">{t('calendarSync.importPending')}</p>
                    )}
                    {one.truncated ? (
                      <p className="text-sm">
                        {t('calendarSync.importTruncated', { max: one.events ?? 0 })}
                      </p>
                    ) : null}
                    {one.problem ? (
                      // A state saved with the import, not news: no alert role to interrupt with.
                      <Alert variant="destructive" role={undefined}>
                        <CircleAlert aria-hidden />
                        <AlertDescription>
                          {t(`calendarSync.problem.${one.problem}`)}
                          {one.syncedAt ? ` ${t('calendarSync.problemKeep')}` : ''}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    <p className="text-sm text-muted-foreground">
                      {t('calendarSync.importNext', { date: at(one.nextSyncAt) })}
                    </p>
                    <ImportActions
                      listingId={listing.id}
                      spaceId={space.id}
                      importId={one.id}
                      host={one.host}
                    />
                  </li>
                ))}
              </ul>
            )}
            <h4 className="text-lg font-semibold">{t('calendarSync.importAddHeading')}</h4>
            {/* Mounted at the limit too, so its message and the focus outlive the last add. */}
            <AddImportForm
              listingId={listing.id}
              spaceId={space.id}
              full={space.imports.length >= CALENDAR_SYNC_LIMITS.importsPerSpace}
            />
          </section>
        </>
      ) : (
        <p>{t('calendarSync.noSpaces')}</p>
      )}
    </div>
  );
}
