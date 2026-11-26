import type { OwnerSpaceCalendar } from '@parkfairy/contracts';
import { expectNoAxeViolations } from '@parkfairy/ui/testing/axe';
import { cleanup, screen, within } from '@testing-library/react';
import { notFound } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadSpaceCalendar } from '@/lib/owner.server';
import { requireSession } from '@/lib/session';
import { LISTING_ID } from '@/test/owner-fixtures';
import { renderWithProviders } from '@/test/render';

import OwnerLayout from '../../../layout';
import CalendarSyncPage, { generateMetadata } from './page';

vi.mock('@/lib/owner.server', () => ({ loadSpaceCalendar: vi.fn() }));
vi.mock('@/lib/session', () => ({
  requireSession: vi.fn(() => Promise.resolve()),
  getLayoutSession: vi.fn(() => Promise.resolve({ user: { id: 'u' } })),
}));
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('not found');
  }),
}));
vi.mock('next-intl/server', async () => {
  const [{ createTranslator, createFormatter }, en, el] = await Promise.all([
    import('next-intl'),
    import('@/messages/en.json'),
    import('@/messages/el.json'),
  ]);
  const catalogs = { en: en.default, el: el.default };
  return {
    getTranslations: ({ locale, namespace }: { locale: 'en' | 'el'; namespace: string }) =>
      Promise.resolve(
        createTranslator({ locale, messages: catalogs[locale], namespace: namespace as never }),
      ),
    getFormatter: ({ locale }: { locale: 'en' | 'el' }) =>
      Promise.resolve(createFormatter({ locale, timeZone: 'UTC' })),
  };
});

const SPACE_A = '22222222-2222-4222-8222-222222222222';
const SPACE_B = '22222222-2222-4222-8222-222222222223';
const IMPORT = '44444444-4444-4444-8444-444444444444';

const calendar = (overrides: Partial<OwnerSpaceCalendar> = {}): OwnerSpaceCalendar => ({
  id: LISTING_ID,
  name: 'Γκαράζ Ερμού',
  contentLocale: 'el',
  timeZone: 'Europe/Athens',
  spaces: [
    { id: SPACE_A, label: 'Α1' },
    { id: SPACE_B, label: 'B2' },
  ],
  space: {
    id: SPACE_A,
    label: 'Α1',
    blocks: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        // 12:30–15:00 in Athens.
        start: '2026-12-05T10:30:00.000Z',
        end: '2026-12-05T13:00:00.000Z',
        source: 'owner',
        note: 'Βάψιμο',
        importId: null,
      },
      {
        id: '33333333-3333-4333-8333-333333333334',
        start: '2026-12-06T22:00:00.000Z',
        end: '2026-12-08T22:00:00.000Z',
        source: 'import',
        note: null,
        importId: IMPORT,
      },
    ],
    truncated: false,
    feed: null,
    imports: [
      {
        id: IMPORT,
        host: 'www.airbnb.com',
        createdAt: '2026-11-20T08:00:00.000Z',
        syncedAt: '2026-11-22T08:00:00.000Z',
        events: 4,
        truncated: false,
        problem: 'timeout',
        nextSyncAt: '2026-11-22T09:00:00.000Z',
      },
    ],
  },
  ...overrides,
});

const show = async (
  value: Awaited<ReturnType<typeof loadSpaceCalendar>>,
  { locale = 'en', query = {} }: { locale?: 'en' | 'el'; query?: Record<string, string> } = {},
) => {
  // One page at a time: a test that shows several sees only the last.
  cleanup();
  vi.mocked(loadSpaceCalendar).mockResolvedValue(value);
  const page = await CalendarSyncPage({
    params: Promise.resolve({ locale, id: LISTING_ID }),
    searchParams: Promise.resolve(query),
  });
  return renderWithProviders(<>{await OwnerLayout({ children: page })}</>, { locale });
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the space calendars page', () => {
  it('sends a stranger to sign in and back, and asks for the space in the address only if it is one', async () => {
    await show(calendar(), { query: { space: SPACE_B } });
    expect(requireSession).toHaveBeenCalledWith(`/owner/listings/${LISTING_ID}/calendar-sync`);
    expect(loadSpaceCalendar).toHaveBeenCalledWith(LISTING_ID, SPACE_B);
    vi.mocked(loadSpaceCalendar).mockClear();
    await show(calendar(), { query: { space: 'x" onload="' } });
    expect(loadSpaceCalendar).toHaveBeenCalledWith(LISTING_ID, undefined);
  });

  it('is a 404 for a listing that isn’t theirs, and an alert when the API can’t answer', async () => {
    await expect(show('not-found')).rejects.toThrow('not found');
    expect(notFound).toHaveBeenCalled();
    await show('unavailable');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Space calendars');
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('shows the space’s blocks as words, the times in the listing’s zone, and the owner’s note', async () => {
    const { container } = await show(calendar());
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Space Α1');
    expect(
      screen.getByRole('heading', { level: 2 }).querySelector('[lang="el"]'),
    ).toHaveTextContent('Α1');
    const blocks = screen.getByRole('region', { name: 'When this space isn’t available' });
    expect(within(blocks).getByText('Dec 5, 2026, 12:30 PM to 3:00 PM')).toBeInTheDocument();
    expect(
      within(blocks).getByText('Dec 7, 2026, 12:00 AM to Dec 9, 2026, 12:00 AM'),
    ).toBeInTheDocument();
    expect(within(blocks).getByText('Βάψιμο').closest('[lang="el"]')).not.toBeNull();
    expect(within(blocks).getByText('From the www.airbnb.com calendar')).toBeInTheDocument();
    // Only the owner's own can be removed here, named by its time.
    expect(
      within(blocks)
        .getAllByRole('button', { name: /^Remove / })
        .map((one) => one.textContent),
    ).toEqual(['Remove Dec 5, 2026, 12:30 PM to 3:00 PM']);
    await expectNoAxeViolations(container);
  });

  it('puts Greek times on the 24-hour clock and names the zone in Greek', async () => {
    await show(calendar(), { locale: 'el' });
    expect(screen.getByText('5 Δεκ 2026, 12:30 έως 15:00')).toBeInTheDocument();
    expect(screen.queryByText(/μ\.μ\./)).toBeNull();
    expect(screen.getByText(/Οι ώρες είναι στη ζώνη ώρας του χώρου:/)).toBeInTheDocument();
    expect(screen.getByText('Europe/Athens')).toHaveAttribute('lang', 'en');
  });

  it('says a calendar’s problem in place, as a state rather than an alert, and that the last check holds', async () => {
    await show(calendar());
    const imports = screen.getByRole('region', { name: 'Bring in another calendar' });
    expect(
      within(imports).getByRole('heading', { name: 'Calendar from www.airbnb.com' }),
    ).toBeInTheDocument();
    expect(
      within(imports).getByText(
        'The site took too long to answer. What its last good check found still applies.',
      ),
    ).toBeInTheDocument();
    expect(within(imports).queryByRole('alert')).toBeNull();
    expect(within(imports).getByText(/Last checked on .*: 4 events to come\./)).toBeInTheDocument();
    expect(within(imports).getByText(/every 30 minutes/)).toBeInTheDocument();
  });

  it('says a calendar not checked yet as such, and the limit in place of the field at three', async () => {
    const pending = calendar().space?.imports[0];
    const three = [0, 1, 2].map((i) => ({
      ...pending!,
      id: `44444444-4444-4444-8444-44444444444${i}`,
      host: `cal${i}.example.com`,
      syncedAt: null,
      events: null,
      problem: null,
    }));
    await show(calendar({ space: { ...calendar().space!, imports: three } }));
    expect(screen.getAllByText('Not checked yet.')).toHaveLength(3);
    expect(screen.queryByLabelText('The other site’s calendar address')).toBeNull();
    expect(screen.getByText(/reached the limit of calendars/)).toBeInTheDocument();
  });

  it('offers the space picker with two spaces or more, each label in the owner’s language', async () => {
    await show(calendar());
    const picker = screen.getByLabelText('Space');
    expect(picker).not.toHaveAttribute('lang');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((one) => one.getAttribute('lang')),
    ).toEqual(['el', 'el']);
    await show(calendar({ spaces: [{ id: SPACE_A, label: 'Α1' }] }));
    // One space: nothing to pick.
    expect(screen.queryByLabelText('Space')).toBeNull();
  });

  it('says a listing with no spaces has nothing to set yet', async () => {
    await show(calendar({ spaces: [], space: null }));
    expect(screen.getByText(/This listing has no spaces yet/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('says what was removed, keyed by it, and ignores an id that isn’t one', async () => {
    await show(calendar(), { query: { removedBlock: '33333333-3333-4333-8333-333333333399' } });
    expect(
      screen.getByRole('heading', { name: 'The unavailable time was removed' }),
    ).toBeInTheDocument();
    await show(calendar(), { query: { removedImport: IMPORT } });
    expect(
      screen.getByRole('heading', { name: 'Removed, with the times it made unavailable.' }),
    ).toBeInTheDocument();
    await show(calendar(), { query: { removedBlock: 'nope' } });
    expect(screen.queryByRole('heading', { name: 'The unavailable time was removed' })).toBeNull();
  });

  it('names the tab for the listing, and plainly when there is none to name', async () => {
    const params = Promise.resolve({ locale: 'en', id: LISTING_ID });
    vi.mocked(loadSpaceCalendar).mockResolvedValue(calendar());
    expect(await generateMetadata({ params, searchParams: Promise.resolve({}) })).toEqual({
      title: 'Space calendars: Γκαράζ Ερμού',
    });
    vi.mocked(loadSpaceCalendar).mockResolvedValue('unavailable');
    expect(await generateMetadata({ params, searchParams: Promise.resolve({}) })).toEqual({
      title: 'Space calendars',
    });
  });
});
