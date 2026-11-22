import { reportMySpaceOccupied } from '@parkfairy/api-client';
import { expectNoAxeViolations } from '@parkfairy/ui/testing/axe';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLIENT_NAMESPACES } from '@/i18n/client-namespaces';
import { routerMock } from '@/test/navigation-mock';
import { answer, refusal } from '@/test/owner-fixtures';
import { rendererFor } from '@/test/render';

import { ReportOccupied } from './report-occupied';

vi.mock('@parkfairy/api-client', () => ({
  client: { setConfig: vi.fn() },
  reportMySpaceOccupied: vi.fn(),
}));
const report = vi.mocked(reportMySpaceOccupied);
const renderInSubtree = rendererFor(CLIENT_NAMESPACES.booking);
const ID = 'b0b0b0b0-0000-4000-8000-000000000001';
const TOTAL = { amountMinor: 700, currency: 'EUR' };

const show = (locale: 'en' | 'el' = 'en') =>
  renderInSubtree(<ReportOccupied id={ID} total={TOTAL} minutes={60} />, { locale });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ReportOccupied (5A.4)', () => {
  it('offers the button with what it is for, and is accessible', async () => {
    const { container } = show();
    const button = screen.getByRole('button', { name: 'Someone is in my space' });
    expect(button).toHaveAccessibleDescription(/any time up to 60 minutes after your stay starts/);
    await expectNoAxeViolations(container);
  });

  it('asks first, saying what will happen and what comes back, and puts the question in focus', async () => {
    const { container } = show();
    await userEvent.click(screen.getByRole('button', { name: 'Someone is in my space' }));
    const question = screen.getByText(/We’ll move you to another free space/);
    expect(question).toHaveFocus();
    expect(question).toHaveTextContent('€7.00');
    expect(report).not.toHaveBeenCalled();
    await expectNoAxeViolations(container);
  });

  it('reports on the second press, with no vehicle or space named by the page, and comes back done', async () => {
    report.mockResolvedValue(answer({ id: ID }) as never);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Someone is in my space' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, find me another space' }));
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith(`/bookings/${ID}?done=occupied`),
    );
    // Only the booking: the API chooses the space.
    expect(report).toHaveBeenCalledExactlyOnceWith({ path: { id: ID } });
  });

  it('ignores a second press while it works', async () => {
    let finish: (value: never) => void = () => undefined;
    report.mockReturnValue(new Promise((resolve) => (finish = resolve)) as never);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Someone is in my space' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, find me another space' }));
    const busy = screen.getByRole('button', { name: 'Finding you a space…' });
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(busy);
    expect(report).toHaveBeenCalledOnce();
    finish(answer({ id: ID }) as never);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledOnce());
  });

  it.each([
    ['OCCUPIED_OUT_OF_WINDOW', /first hour/],
    ['OCCUPIED_REPORTED', /already told us/],
    ['OCCUPIED_NEEDS_SUPPORT', /contact Parkfairy support/],
    ['BOOKING_NOT_FOUND', /can’t find this booking/],
    ['SOMETHING_ELSE', /Something went wrong/],
  ])('says %s in words', async (code, words) => {
    report.mockResolvedValue(refusal(code, 409) as never);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Someone is in my space' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, find me another space' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it('keeps the confirm button for a failure that may pass, such as a lost connection', async () => {
    report.mockResolvedValue(refusal('SOMETHING_ELSE', 500) as never);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Someone is in my space' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, find me another space' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Yes, find me another space' })).toBeEnabled();
  });

  it('says it is working in a status region, not only on the button', async () => {
    let finish: (value: never) => void = () => undefined;
    report.mockReturnValue(new Promise((resolve) => (finish = resolve)) as never);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Someone is in my space' }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, find me another space' }));
    expect(screen.getByRole('status')).toHaveTextContent('Finding you a space…');
    finish(answer({ id: ID }) as never);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledOnce());
  });

  it.each(['OCCUPIED_OUT_OF_WINDOW', 'OCCUPIED_REPORTED', 'OCCUPIED_NEEDS_SUPPORT'])(
    'takes the confirm button away after %s, which another press cannot change',
    async (code) => {
      report.mockResolvedValue(refusal(code, 409) as never);
      show();
      await userEvent.click(screen.getByRole('button', { name: 'Someone is in my space' }));
      await userEvent.click(screen.getByRole('button', { name: 'Yes, find me another space' }));
      expect(await screen.findByRole('alert')).toBeVisible();
      expect(
        screen.queryByRole('button', { name: 'Yes, find me another space' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
    },
  );

  it('goes back with “Not now”, the focus where the question began', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Someone is in my space' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.getByRole('button', { name: 'Someone is in my space' })).toHaveFocus();
    expect(report).not.toHaveBeenCalled();
  });

  it('speaks Greek', async () => {
    show('el');
    await userEvent.click(screen.getByRole('button', { name: 'Κάποιος είναι στη θέση μου' }));
    expect(screen.getByText(/Θα σας μεταφέρουμε σε άλλη ελεύθερη θέση/)).toHaveTextContent('7,00');
    expect(screen.getByRole('button', { name: 'Ναι, βρείτε μου άλλη θέση' })).toBeInTheDocument();
  });
});
