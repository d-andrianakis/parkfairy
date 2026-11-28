import {
  acceptRequest,
  cancelListingBooking,
  declineRequest,
  saveListingBookingMode,
} from '@parkfairy/api-client';
import type { OwnerBookingRequests, OwnerListingBookings } from '@parkfairy/contracts';
import { expectNoAxeViolations } from '@parkfairy/ui/testing/axe';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { redirect } from '@/i18n/navigation';
import { loadOwnerBookings, loadOwnerRequests } from '@/lib/bookings.server';
import { requireSession } from '@/lib/session';
import { routerMock } from '@/test/navigation-mock';
import { answer, LISTING_ID, refusal } from '@/test/owner-fixtures';
import { renderWithProviders } from '@/test/render';

import OwnerLayout from './layout';
import OwnerBookingsPage, { generateMetadata } from './listings/[id]/bookings/page';

vi.mock('@/lib/bookings.server', () => ({
  loadOwnerBookings: vi.fn(),
  loadOwnerRequests: vi.fn(),
}));
vi.mock('@parkfairy/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@parkfairy/api-client')>()),
  cancelListingBooking: vi.fn(),
  acceptRequest: vi.fn(),
  declineRequest: vi.fn(),
  saveListingBookingMode: vi.fn(),
}));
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
      Promise.resolve(createFormatter({ locale, timeZone: 'Europe/Athens' })),
  };
});

const renderInOwnerArea = async (page: ReactElement, locale: 'en' | 'el' = 'en') =>
  renderWithProviders(<>{await OwnerLayout({ children: page })}</>, { locale });

const booking = (id: string, reference: string, cancellable = true) => ({
  id,
  reference,
  spaceLabel: 'Α1',
  start: '2099-12-10T08:00:00.000Z',
  end: '2099-12-10T10:00:00.000Z',
  driverName: 'Νίκος Οδηγός',
  vehiclePlate: 'IKB1234',
  total: { amountMinor: 400, currency: 'EUR' as const },
  cancellable,
});
const listing = (overrides: Partial<OwnerListingBookings> = {}): OwnerListingBookings => ({
  id: LISTING_ID,
  name: 'Γκαράζ Ερμού',
  contentLocale: 'el',
  bookings: [
    booking('b0b0b0b0-0000-4000-8000-000000000001', 'K7M4-Q2ZD'),
    booking('b0b0b0b0-0000-4000-8000-000000000002', 'H3J8-W4XY', false),
  ],
  previous: null,
  next: null,
  ...overrides,
});

/** Places in the list, as the API gives them out. */
const PLACE = '4100000000000_b0b0b0b0-0000-4000-8000-000000000001';
const LATER = '4100000003600_b0b0b0b0-0000-4000-8000-000000000002';

const NO_REQUESTS: OwnerBookingRequests = {
  requests: [],
  more: false,
  bookingMode: 'instant',
  canSetMode: true,
};

const show = async (
  found: Awaited<ReturnType<typeof loadOwnerBookings>>,
  query: Record<string, string> = {},
  locale: 'en' | 'el' = 'en',
  cancelled?: string,
) => {
  vi.mocked(loadOwnerBookings).mockResolvedValue(found);
  return renderInOwnerArea(
    await OwnerBookingsPage({
      params: Promise.resolve({ locale, id: LISTING_ID }),
      searchParams: Promise.resolve({ ...query, ...(cancelled ? { cancelled } : {}) }),
    }),
    locale,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  // An instant listing with nothing asked for, read by its primary owner, unless a test says otherwise.
  vi.mocked(loadOwnerRequests).mockResolvedValue(NO_REQUESTS);
});

const REQUEST_ID = 'c0c0c0c0-0000-4000-8000-000000000009';
const waiting = (more = false): OwnerBookingRequests => ({
  requests: [
    {
      id: REQUEST_ID,
      reference: 'R3QS-T7AB',
      spaceLabel: 'Α2',
      start: '2026-12-10T08:00:00.000Z',
      end: '2026-12-10T10:00:00.000Z',
      driverName: 'Μαρία Οδηγός',
      vehiclePlate: 'IKB1234',
      total: { amountMinor: 800, currency: 'EUR' },
      answerBy: '2026-12-09T09:30:00.000Z',
    },
  ],
  more,
  bookingMode: 'request',
  canSetMode: true,
});

describe('requests to answer (5A.8)', () => {
  it('lists each with who asks, the car and by when, and accepts with one press', async () => {
    vi.mocked(loadOwnerRequests).mockResolvedValue(waiting());
    vi.mocked(acceptRequest).mockResolvedValue(answer(undefined) as never);
    const { container } = await show(listing());
    const section = screen.getByRole('region', { name: 'Requests to answer' });
    expect(
      within(section).getByRole('heading', { level: 3, name: 'Request R3QS-T7AB' }),
    ).toBeVisible();
    expect(within(section).getByText('IKB1234')).toBeVisible();
    expect(within(section).getByText('Answer by')).toBeVisible();
    expect(within(section).getByText(/Dec 9/)).toBeVisible();
    await expectNoAxeViolations(container);
    await userEvent.click(
      within(section).getByRole('button', { name: 'Accept request R3QS-T7AB' }),
    );
    expect(acceptRequest).toHaveBeenCalledWith({ path: { id: LISTING_ID, bookingId: REQUEST_ID } });
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith({
        pathname: `/owner/listings/${LISTING_ID}/bookings`,
        query: { answered: 'R3QS-T7AB', outcome: 'accepted' },
      }),
    );
  });

  it('declines only with a reason from the list, which takes the focus first', async () => {
    vi.mocked(loadOwnerRequests).mockResolvedValue(waiting());
    vi.mocked(declineRequest).mockResolvedValue(answer(undefined) as never);
    await show(listing());
    await userEvent.click(screen.getByRole('button', { name: 'Decline request R3QS-T7AB' }));
    const reason = screen.getByRole('combobox', {
      name: 'Why are you declining request R3QS-T7AB?',
    });
    await waitFor(() => expect(reason).toHaveFocus());
    expect(
      within(reason)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([
      'Choose a reason',
      'The space isn’t available then',
      'The vehicle won’t fit the space',
      'Another reason',
    ]);
    // No reason: said, and nothing sent.
    await userEvent.click(screen.getByRole('button', { name: 'Decline request R3QS-T7AB' }));
    expect(declineRequest).not.toHaveBeenCalled();
    expect(reason).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Choose a reason to decline')).toBeVisible();
    // The hint stays, and both are read from the field.
    expect(reason).toHaveAccessibleDescription(
      'The driver sees this reason. Nothing is charged. Choose a reason to decline',
    );
    await expectNoAxeViolations(document.body);
    await userEvent.selectOptions(reason, 'vehicle_wont_fit');
    await userEvent.click(screen.getByRole('button', { name: 'Decline request R3QS-T7AB' }));
    expect(declineRequest).toHaveBeenCalledWith({
      path: { id: LISTING_ID, bookingId: REQUEST_ID },
      body: { reason: 'vehicle_wont_fit' },
    });
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith({
        pathname: `/owner/listings/${LISTING_ID}/bookings`,
        query: { answered: 'R3QS-T7AB', outcome: 'declined' },
      }),
    );
  });

  it('gives the focus back to Decline after Back, and translates a refusal', async () => {
    vi.mocked(loadOwnerRequests).mockResolvedValue(waiting());
    vi.mocked(acceptRequest).mockResolvedValue(refusal('REQUEST_NOT_OPEN') as never);
    await show(listing());
    await userEvent.click(screen.getByRole('button', { name: 'Decline request R3QS-T7AB' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep request R3QS-T7AB' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Decline request R3QS-T7AB' })).toHaveFocus(),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Accept request R3QS-T7AB' }));
    expect(
      await screen.findByText(/no longer waiting for an answer: it was answered, withdrawn/),
    ).toBeVisible();
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it('says what was just done, in a notice that takes the focus, in both languages', async () => {
    await show(listing(), { answered: 'R3QS-T7AB', outcome: 'declined' });
    const heading = screen.getByRole('heading', { name: /Request R3QS-T7AB declined/ });
    await waitFor(() => expect(heading).toHaveFocus());
    await show(listing(), { answered: 'R3QS-T7AB', outcome: 'accepted' }, 'el');
    expect(screen.getByRole('heading', { name: /Το αίτημα R3QS-T7AB έγινε δεκτό/ })).toBeVisible();
    // Made-up words in the query say nothing.
    await show(listing(), { answered: '<b>x</b>', outcome: 'accepted' });
    expect(screen.queryByRole('heading', { name: /accepted/ })).toBeNull();
  });

  it('says when none wait on a request listing, says nothing on an instant one, and says there are more', async () => {
    await show(listing());
    expect(screen.queryByRole('region', { name: 'Requests to answer' })).toBeNull();
    vi.mocked(loadOwnerRequests).mockResolvedValue({ ...NO_REQUESTS, bookingMode: 'request' });
    await show(listing());
    expect(screen.getByText('No requests are waiting for an answer.')).toBeVisible();
    vi.mocked(loadOwnerRequests).mockResolvedValue(waiting(true));
    await show(listing());
    expect(screen.getByText(/Only the 50 due soonest are shown/)).toBeVisible();
  });
});

describe('how drivers book (5A.8, #94)', () => {
  it('switches between instant and request, said beside the button', async () => {
    vi.mocked(saveListingBookingMode).mockResolvedValue(answer({ mode: 'request' }) as never);
    const { container } = await show(listing());
    const section = screen.getByRole('region', { name: 'How drivers book' });
    expect(within(section).getByRole('radio', { name: 'Instant booking' })).toBeChecked();
    await userEvent.click(within(section).getByRole('radio', { name: 'Request to book' }));
    await userEvent.click(within(section).getByRole('button', { name: 'Save' }));
    expect(saveListingBookingMode).toHaveBeenCalledWith({
      path: { id: LISTING_ID },
      body: { mode: 'request' },
    });
    const said = await within(section).findByRole('status');
    expect(said).toHaveTextContent('Saved: new bookings need your answer.');
    // In the tree from the start, so screen readers read what arrives.
    expect(said).toHaveClass('empty:sr-only');
    expect(said).not.toHaveClass('empty:hidden');
    expect(routerMock.refresh).toHaveBeenCalled();
    await expectNoAxeViolations(container);
  });

  it('isn’t there for a manager, who may not switch it', async () => {
    vi.mocked(loadOwnerRequests).mockResolvedValue({ ...NO_REQUESTS, canSetMode: false });
    await show(listing());
    expect(screen.queryByRole('region', { name: 'How drivers book' })).toBeNull();
  });
});

describe('a listing’s bookings page', () => {
  it('marks Greek words in an English listing’s space, and in a driver’s name', async () => {
    const english = listing({ name: 'Garage on Οδός Ερμού', contentLocale: 'en' });
    const { container, unmount } = await show(english);
    const [first] = screen.getAllByRole('listitem');
    const space = within(first as HTMLElement).getByText('Α1');
    expect(space).toHaveAttribute('lang', 'el');
    expect(space.parentElement).toHaveAttribute('lang', 'en');
    // The driver's name has no language of its own, but Greek letters are Greek.
    const driver = within(first as HTMLElement).getByText('Νίκος Οδηγός');
    expect(driver).toHaveAttribute('lang', 'el');
    expect(driver.closest('bdi')).not.toHaveAttribute('lang');
    expect(screen.getByText('Οδός Ερμού')).toHaveAttribute('lang', 'el');
    await expectNoAxeViolations(container);
    unmount();

    // On a Greek page they are the page's own.
    await show(english, {}, 'el');
    const [greekFirst] = screen.getAllByRole('listitem');
    expect(within(greekFirst as HTMLElement).getByText('Νίκος Οδηγός')).not.toHaveAttribute('lang');
  });

  it('shows who is coming in which car, and lets the owner call off what hasn’t begun', async () => {
    const { container } = await show(listing());
    expect(requireSession).toHaveBeenCalledWith(`/owner/listings/${LISTING_ID}/bookings`);
    expect(loadOwnerBookings).toHaveBeenCalledWith(LISTING_ID, '', '');
    expect(screen.getByRole('heading', { level: 1, name: 'Bookings' })).toBeVisible();
    expect(screen.getByText('Γκαράζ Ερμού')).toHaveAttribute('lang', 'el');
    const [first, second] = screen.getAllByRole('listitem');
    expect(
      within(first as HTMLElement).getByRole('heading', { name: 'Booking K7M4-Q2ZD' }),
    ).toBeVisible();
    expect(within(first as HTMLElement).getByText('Νίκος Οδηγός')).toBeInTheDocument();
    expect(within(first as HTMLElement).getByText('IKB1234')).toBeInTheDocument();
    expect(
      within(first as HTMLElement).getByRole('button', { name: 'Cancel booking K7M4-Q2ZD' }),
    ).toBeInTheDocument();
    expect(within(second as HTMLElement).queryByRole('button')).not.toBeInTheDocument();
    expect(within(second as HTMLElement).getByText(/Under way/)).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });

  it('names the booking just called off, in a notice that takes the focus', async () => {
    await show(listing(), {}, 'en', 'H3J8-W4XY');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Booking H3J8-W4XY cancelled' }),
    ).toBeVisible();
    // Only a reference reads back: anything else in the URL says nothing.
    await show(listing(), {}, 'en', '<script>');
    expect(screen.queryByText(/<script>/)).not.toBeInTheDocument();
  });

  it('says a second cancel too, though only the query changed and the page stayed', async () => {
    const page = async (cancelled: string) =>
      OwnerLayout({
        children: await OwnerBookingsPage({
          params: Promise.resolve({ locale: 'en', id: LISTING_ID }),
          searchParams: Promise.resolve({ after: PLACE, cancelled }),
        }),
      });
    vi.mocked(loadOwnerBookings).mockResolvedValue(listing());
    const { rerender } = renderWithProviders(<>{await page('H3J8-W4XY')}</>);
    // Where `RouteFocus` puts the focus after a navigation.
    const main = document.createElement('main');
    main.id = 'main-content';
    main.tabIndex = -1;
    document.body.append(main);
    main.focus();
    rerender(<>{await page('K7M4-Q2ZD')}</>);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Booking K7M4-Q2ZD cancelled' }),
    ).toHaveFocus();
    main.remove();
  });

  it('isolates the driver’s name, and leads back to closures', async () => {
    await show(listing());
    expect(screen.getAllByText('Νίκος Οδηγός')[0]?.closest('bdi')).toHaveTextContent(
      /^Νίκος Οδηγός$/,
    );
    expect(screen.getByRole('link', { name: 'Closures and special hours' })).toHaveAttribute(
      'href',
      `/en/owner/listings/${LISTING_ID}/closures`,
    );
  });

  it('treats another owner’s listing as none at all, and an outage as an outage', async () => {
    await expect(show('not-found')).rejects.toThrow('not found');
    await show('unavailable');
    expect(screen.getByRole('alert')).toHaveTextContent('try again');
  });

  it('says when there are none, and pages through many from a place in the list', async () => {
    const none = await show(listing({ bookings: [] }));
    expect(screen.getByText('There are no bookings yet.')).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument();
    none.unmount();

    const paged = await show(listing({ previous: PLACE, next: LATER }), { after: PLACE });
    expect(loadOwnerBookings).toHaveBeenLastCalledWith(LISTING_ID, PLACE, '');
    const pages = screen.getByRole('navigation', { name: 'Pages' });
    expect(within(pages).getByRole('link', { name: 'Previous page' })).toHaveAttribute(
      'href',
      `/en/owner/listings/${LISTING_ID}/bookings?before=${PLACE}`,
    );
    expect(within(pages).getByRole('link', { name: 'Next page' })).toHaveAttribute(
      'href',
      `/en/owner/listings/${LISTING_ID}/bookings?after=${LATER}`,
    );
    paged.unmount();
    await show(listing({ previous: PLACE }), { before: LATER });
    expect(loadOwnerBookings).toHaveBeenLastCalledWith(LISTING_ID, '', LATER);
    expect(screen.queryByRole('link', { name: 'Next page' })).not.toBeInTheDocument();
  });

  it('starts from the first page for a place it never gave out, an old page number, or both ways', async () => {
    const queries: Record<string, string>[] = [
      { after: 'x' },
      { after: '999999999999999_b0b0b0b0-0000-4000-8000-000000000001' },
      { page: '3' },
      { after: PLACE, before: LATER },
    ];
    for (const query of queries) {
      await show(listing(), query);
      expect(loadOwnerBookings).toHaveBeenLastCalledWith(LISTING_ID, '', '');
    }
  });

  it('goes to the first page when nothing is left from a place, the cancel notice kept', async () => {
    await show(listing({ bookings: [] }), { after: PLACE }, 'en', 'K7M4-Q2ZD');
    expect(redirect).toHaveBeenCalledWith({
      href: {
        pathname: `/owner/listings/${LISTING_ID}/bookings`,
        query: { cancelled: 'K7M4-Q2ZD' },
      },
      locale: 'en',
    });
  });

  it('goes there from either side, in the page’s language, with nothing made up in the URL', async () => {
    const first = (query: Record<string, string>, locale: 'en' | 'el') => ({
      href: { pathname: `/owner/listings/${LISTING_ID}/bookings`, query },
      locale,
    });
    const none = await show(listing({ bookings: [] }), { before: LATER }, 'el');
    expect(redirect).toHaveBeenLastCalledWith(first({}, 'el'));
    none.unmount();
    await show(listing({ bookings: [] }), { after: PLACE }, 'en', '<script>');
    expect(redirect).toHaveBeenLastCalledWith(first({}, 'en'));
  });

  it('brings a cancel made from a place in the list back to it', async () => {
    vi.mocked(cancelListingBooking).mockResolvedValue(answer(undefined) as never);
    const { container } = await show(listing({ previous: PLACE, next: LATER }), { before: LATER });
    await expectNoAxeViolations(container);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel booking K7M4-Q2ZD' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith({
        pathname: `/owner/listings/${LISTING_ID}/bookings`,
        query: { before: LATER, cancelled: 'K7M4-Q2ZD' },
      }),
    );
  });

  it('speaks Greek', async () => {
    await show(listing({ previous: PLACE, next: LATER }), { after: PLACE }, 'el');
    expect(screen.getByRole('heading', { level: 1, name: 'Κρατήσεις' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Ακύρωση της κράτησης K7M4-Q2ZD' }),
    ).toBeInTheDocument();
    // The locale prefix is next-intl's, which the test stand-in doesn't render.
    const pages = screen.getByRole('navigation', { name: 'Σελίδες' });
    const href = (name: string) => within(pages).getByRole('link', { name }).getAttribute('href');
    const path = `/owner/listings/${LISTING_ID}/bookings`;
    expect(href('Προηγούμενη σελίδα')?.endsWith(`${path}?before=${PLACE}`)).toBe(true);
    expect(href('Επόμενη σελίδα')?.endsWith(`${path}?after=${LATER}`)).toBe(true);
  });

  it('names the tab for the listing', async () => {
    vi.mocked(loadOwnerBookings).mockResolvedValue(listing());
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: 'en', id: LISTING_ID }),
      searchParams: Promise.resolve({}),
    });
    expect(metadata.title).toBe('Bookings for “Γκαράζ Ερμού”');
  });
});
