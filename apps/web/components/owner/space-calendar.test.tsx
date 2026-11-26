import {
  addSpaceBlock,
  addSpaceCalendarImport,
  createSpaceCalendarFeed,
  removeSpaceBlock,
  removeSpaceCalendarFeed,
  removeSpaceCalendarImport,
  syncSpaceCalendarImport,
} from '@parkfairy/api-client';
import { expectNoAxeViolations } from '@parkfairy/ui/testing/axe';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLIENT_NAMESPACES } from '@/i18n/client-namespaces';
import { routerMock } from '@/test/navigation-mock';
import { answer, LISTING_ID, refusal } from '@/test/owner-fixtures';
import { rendererFor } from '@/test/render';

import {
  AddBlockForm,
  AddImportForm,
  FeedPanel,
  ImportActions,
  RemoveBlockButton,
} from './space-calendar';

vi.mock('@parkfairy/api-client', () => ({
  client: { setConfig: vi.fn() },
  addSpaceBlock: vi.fn(),
  addSpaceCalendarImport: vi.fn(),
  createSpaceCalendarFeed: vi.fn(),
  removeSpaceBlock: vi.fn(),
  removeSpaceCalendarFeed: vi.fn(),
  removeSpaceCalendarImport: vi.fn(),
  syncSpaceCalendarImport: vi.fn(),
}));
const renderInSubtree = rendererFor(CLIENT_NAMESPACES.owner);
const SPACE = '22222222-2222-4222-8222-222222222222';
const BLOCK = '33333333-3333-4333-8333-333333333333';
const IMPORT = '44444444-4444-4444-8444-444444444444';
const TODAY = new Date().toISOString().slice(0, 10);
const FEED_URL =
  'https://parkfairy.example/api/v1/calendar/feeds/abcdefghijabcdefghijabcdefghijabcdefghijabc.ics';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AddBlockForm', () => {
  const show = (locale: 'en' | 'el' = 'en') =>
    renderInSubtree(<AddBlockForm listingId={LISTING_ID} spaceId={SPACE} today={TODAY} />, {
      locale,
    });

  it('sends the times on the listing’s clock, with the note, and says it is saved', async () => {
    vi.mocked(addSpaceBlock).mockResolvedValue(answer({}) as never);
    const { container } = show();
    await userEvent.selectOptions(screen.getByLabelText('From (time)'), '10:30');
    await userEvent.selectOptions(screen.getByLabelText('Until (time)'), '14:00');
    await userEvent.type(screen.getByLabelText(/Your note/), ' Repainting ');
    await userEvent.click(screen.getByRole('button', { name: 'Make unavailable' }));
    await waitFor(() =>
      expect(addSpaceBlock).toHaveBeenCalledWith({
        path: { id: LISTING_ID, spaceId: SPACE },
        body: {
          startDate: TODAY,
          startTime: '10:30',
          endDate: TODAY,
          endTime: '14:00',
          note: 'Repainting',
        },
      }),
    );
    expect(await screen.findByText('Saved: the space can’t be booked then.')).toBeInTheDocument();
    expect(routerMock.refresh).toHaveBeenCalled();
    await expectNoAxeViolations(container);
  });

  it('says an end before the start at the field, sending nothing', async () => {
    show();
    await userEvent.selectOptions(screen.getByLabelText('From (time)'), '18:00');
    await userEvent.selectOptions(screen.getByLabelText('Until (time)'), '09:00');
    await userEvent.click(screen.getByRole('button', { name: 'Make unavailable' }));
    const field = screen.getByLabelText('Until (time)');
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('“Until” must be after “From”');
    expect(addSpaceBlock).not.toHaveBeenCalled();
  });

  it('moves the end day with a later start day', async () => {
    show();
    const start = screen.getByLabelText('From (day)');
    await userEvent.clear(start);
    await userEvent.type(start, '2030-05-06');
    expect(screen.getByLabelText('Until (day)')).toHaveValue('2030-05-06');
  });

  it('says a booking is in the way, with the way to the bookings, in Greek', async () => {
    vi.mocked(addSpaceBlock).mockResolvedValue({
      ...refusal('SPACE_BOOKED'),
      error: { code: 'SPACE_BOOKED', statusCode: 409, message: 'SPACE_BOOKED', bookings: 2 },
    } as never);
    show('el');
    await userEvent.click(screen.getByRole('button', { name: 'Προσθήκη διαστήματος' }));
    expect(await screen.findByText(/Υπάρχουν 2 κρατήσεις σε αυτό το διάστημα/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /κρατήσεις/i })).toHaveAttribute(
      'href',
      expect.stringMatching(new RegExp(`/owner/listings/${LISTING_ID}/bookings$`)),
    );
  });

  it('says an overlap with the owner’s own', async () => {
    vi.mocked(addSpaceBlock).mockResolvedValue(refusal('BLOCK_OVERLAP') as never);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Make unavailable' }));
    expect(
      await screen.findByText('Part of that time is already set as unavailable.'),
    ).toBeInTheDocument();
  });
});

describe('RemoveBlockButton', () => {
  it('names the time, removes it and comes back saying so, keyed by the block', async () => {
    vi.mocked(removeSpaceBlock).mockResolvedValue(answer(undefined) as never);
    renderInSubtree(
      <RemoveBlockButton
        listingId={LISTING_ID}
        spaceId={SPACE}
        blockId={BLOCK}
        when="5 Dec, 10:00 – 12:00"
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Remove 5 Dec, 10:00 – 12:00' }));
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith({
        pathname: `/owner/listings/${LISTING_ID}/calendar-sync`,
        query: { space: SPACE, removedBlock: BLOCK },
      }),
    );
  });

  it('counts one already gone as removed', async () => {
    vi.mocked(removeSpaceBlock).mockResolvedValue(refusal('BLOCK_NOT_FOUND', 404) as never);
    renderInSubtree(
      <RemoveBlockButton listingId={LISTING_ID} spaceId={SPACE} blockId={BLOCK} when="x" />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Remove x' }));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalled());
  });
});

describe('FeedPanel', () => {
  it('makes the address in the page’s language, shows it once with its warning and takes the focus there', async () => {
    vi.mocked(createSpaceCalendarFeed).mockResolvedValue(answer({ url: FEED_URL }) as never);
    const { container } = renderInSubtree(
      <FeedPanel listingId={LISTING_ID} spaceId={SPACE} shared={false} />,
      { locale: 'el' },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Δημιουργία διεύθυνσης' }));
    const field = await screen.findByLabelText('Η διεύθυνση ημερολογίου αυτής της θέσης');
    expect(createSpaceCalendarFeed).toHaveBeenCalledWith({
      path: { id: LISTING_ID, spaceId: SPACE },
      body: { locale: 'el' },
    });
    expect(field).toHaveValue(FEED_URL);
    expect(field).toHaveAttribute('readonly');
    expect(field).toHaveAccessibleDescription(/μόνο αυτή τη φορά/);
    await waitFor(() => expect(field).toHaveFocus());
    await expectNoAxeViolations(container);
  });

  it('copies the address and says so', async () => {
    vi.mocked(createSpaceCalendarFeed).mockResolvedValue(answer({ url: FEED_URL }) as never);
    const user = userEvent.setup();
    renderInSubtree(<FeedPanel listingId={LISTING_ID} spaceId={SPACE} shared={false} />);
    await user.click(screen.getByRole('button', { name: 'Make the address' }));
    await user.click(await screen.findByRole('button', { name: 'Copy the address' }));
    expect(await navigator.clipboard.readText()).toBe(FEED_URL);
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('offers a new address, which stops the old one, and stopping', async () => {
    vi.mocked(removeSpaceCalendarFeed).mockResolvedValue(answer(undefined) as never);
    renderInSubtree(<FeedPanel listingId={LISTING_ID} spaceId={SPACE} shared />);
    expect(screen.getByRole('button', { name: 'Make a new address' })).toHaveAccessibleDescription(
      'A new address stops the old one working.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
    expect(
      await screen.findByText('Sharing stopped. The address no longer works.'),
    ).toBeInTheDocument();
    expect(routerMock.refresh).toHaveBeenCalled();
  });
});

describe('FeedPanel, after the change', () => {
  it('puts the focus on the button left once sharing has stopped', async () => {
    vi.mocked(removeSpaceCalendarFeed).mockResolvedValue(answer(undefined) as never);
    const { rerender } = renderInSubtree(
      <FeedPanel listingId={LISTING_ID} spaceId={SPACE} shared />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
    await waitFor(() => expect(routerMock.refresh).toHaveBeenCalled());
    // The refresh brings the page back unshared.
    rerender(<FeedPanel listingId={LISTING_ID} spaceId={SPACE} shared={false} />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Make the address' })).toHaveFocus(),
    );
  });

  it('describes what stopping does', () => {
    renderInSubtree(<FeedPanel listingId={LISTING_ID} spaceId={SPACE} shared />);
    expect(screen.getByRole('button', { name: 'Stop sharing' })).toHaveAccessibleDescription(
      'The address stops working for everyone who has it.',
    );
  });

  it('selects the address and says so when the clipboard refuses', async () => {
    vi.mocked(createSpaceCalendarFeed).mockResolvedValue(answer({ url: FEED_URL }) as never);
    const user = userEvent.setup();
    renderInSubtree(<FeedPanel listingId={LISTING_ID} spaceId={SPACE} shared={false} />);
    await user.click(screen.getByRole('button', { name: 'Make the address' }));
    const field = await screen.findByLabelText('This space’s calendar address');
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'Copy the address' }));
    expect(
      await screen.findByText('Couldn’t copy. The address is selected: copy it yourself.'),
    ).toBeInTheDocument();
    expect(field).toHaveFocus();
  });
});

describe('AddImportForm', () => {
  it('sends the address as typed, and says it will be checked', async () => {
    vi.mocked(addSpaceCalendarImport).mockResolvedValue(answer({}) as never);
    const { container } = renderInSubtree(
      <AddImportForm listingId={LISTING_ID} spaceId={SPACE} full={false} />,
    );
    await userEvent.type(
      screen.getByLabelText('The other site’s calendar address'),
      'webcal://cal.example.com/a.ics',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Bring it in' }));
    await waitFor(() =>
      expect(addSpaceCalendarImport).toHaveBeenCalledWith({
        path: { id: LISTING_ID, spaceId: SPACE },
        body: { url: 'webcal://cal.example.com/a.ics' },
      }),
    );
    expect(
      await screen.findByText('Added. It will be checked within a minute.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('The other site’s calendar address')).toHaveValue('');
    await expectNoAxeViolations(container);
  });

  it('refuses an address we never fetch at the field, in Greek', async () => {
    renderInSubtree(<AddImportForm listingId={LISTING_ID} spaceId={SPACE} full={false} />, {
      locale: 'el',
    });
    const field = screen.getByLabelText('Η διεύθυνση ημερολογίου του άλλου ιστότοπου');
    await userEvent.type(field, 'http://192.168.1.1/cal.ics');
    await userEvent.click(screen.getByRole('button', { name: 'Προσθήκη ημερολογίου' }));
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAccessibleDescription(/https:\/\/ ή webcal:\/\//);
    expect(addSpaceCalendarImport).not.toHaveBeenCalled();
  });

  it('says it is there already', async () => {
    vi.mocked(addSpaceCalendarImport).mockResolvedValue(refusal('IMPORT_EXISTS') as never);
    renderInSubtree(<AddImportForm listingId={LISTING_ID} spaceId={SPACE} full={false} />);
    await userEvent.type(
      screen.getByLabelText('The other site’s calendar address'),
      'https://cal.example.com/a.ics',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Bring it in' }));
    expect(
      await screen.findByText('That calendar is already brought in for this space.'),
    ).toBeInTheDocument();
  });
});

describe('AddImportForm at the limit', () => {
  it('keeps what the last add said, and puts the focus on why the field went', async () => {
    vi.mocked(addSpaceCalendarImport).mockResolvedValue(answer({}) as never);
    const { rerender } = renderInSubtree(
      <AddImportForm listingId={LISTING_ID} spaceId={SPACE} full={false} />,
    );
    await userEvent.type(
      screen.getByLabelText('The other site’s calendar address'),
      'https://cal.example.com/a.ics',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Bring it in' }));
    expect(
      await screen.findByText('Added. It will be checked within a minute.'),
    ).toBeInTheDocument();
    rerender(<AddImportForm listingId={LISTING_ID} spaceId={SPACE} full />);
    const limit = screen.getByText(/reached the limit of calendars/);
    await waitFor(() => expect(limit).toHaveFocus());
    expect(screen.getByText('Added. It will be checked within a minute.')).toBeInTheDocument();
    expect(screen.queryByLabelText('The other site’s calendar address')).toBeNull();
  });

  it('takes no focus when the page simply opens full', () => {
    renderInSubtree(<AddImportForm listingId={LISTING_ID} spaceId={SPACE} full />);
    expect(screen.getByText(/reached the limit of calendars/)).not.toHaveFocus();
  });
});

describe('ImportActions', () => {
  const show = () =>
    renderInSubtree(
      <ImportActions
        listingId={LISTING_ID}
        spaceId={SPACE}
        importId={IMPORT}
        host="cal.example.com"
      />,
    );

  it('asks for a check now, and says when it comes', async () => {
    vi.mocked(syncSpaceCalendarImport).mockResolvedValue(answer({}) as never);
    show();
    await userEvent.click(
      screen.getByRole('button', { name: 'Check the cal.example.com calendar now' }),
    );
    expect(await screen.findByText('It will be checked within a minute.')).toBeInTheDocument();
    expect(syncSpaceCalendarImport).toHaveBeenCalledWith({
      path: { id: LISTING_ID, spaceId: SPACE, importId: IMPORT },
    });
  });

  it('says a check came too soon', async () => {
    vi.mocked(syncSpaceCalendarImport).mockResolvedValue(refusal('SYNC_TOO_SOON') as never);
    show();
    await userEvent.click(
      screen.getByRole('button', { name: 'Check the cal.example.com calendar now' }),
    );
    expect(await screen.findByText(/checked a moment ago/)).toBeInTheDocument();
  });

  it('removes it and comes back saying so', async () => {
    vi.mocked(removeSpaceCalendarImport).mockResolvedValue(answer(undefined) as never);
    show();
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove the cal.example.com calendar' }),
    );
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith({
        pathname: `/owner/listings/${LISTING_ID}/calendar-sync`,
        query: { space: SPACE, removedImport: IMPORT },
      }),
    );
  });
});
