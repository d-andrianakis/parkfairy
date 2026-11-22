import { extendMyStay, type ExtensionOption } from '@parkfairy/api-client';
import { expectNoAxeViolations } from '@parkfairy/ui/testing/axe';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CLIENT_NAMESPACES } from '@/i18n/client-namespaces';
import { routerMock } from '@/test/navigation-mock';
import { answer, refusal } from '@/test/owner-fixtures';
import { rendererFor } from '@/test/render';

import { ExtendStay } from './extend-stay';

vi.mock('@parkfairy/api-client', () => ({
  client: { setConfig: vi.fn() },
  extendMyStay: vi.fn(),
}));
const extend = vi.mocked(extendMyStay);
const renderInSubtree = rendererFor(CLIENT_NAMESPACES.booking);
const ID = 'b0b0b0b0-0000-4000-8000-000000000001';
const NEXT = 'b0b0b0b0-0000-4000-8000-000000000002';
// 12:00 Athens in winter: the stay ends here and the extra time begins.
const START = '2026-12-10T10:00:00.000Z';
const at = (minutes: number) => new Date(Date.parse(START) + minutes * 60_000).toISOString();
const option = (
  minutes: number,
  amountMinor: number,
  unavailable: ExtensionOption['unavailable'] = null,
): ExtensionOption => ({
  minutes,
  end: at(minutes),
  total: { amountMinor, currency: 'EUR' },
  unavailable,
});
const OPTIONS = [option(30, 100), option(60, 200), option(120, 400), option(240, 800, 'closed')];

const show = (options = OPTIONS, locale: 'en' | 'el' = 'en', start = START) =>
  renderInSubtree(
    <ExtendStay
      id={ID}
      start={start}
      options={options}
      holdMinutes={10}
      timeZone="Europe/Athens"
    />,
    { locale },
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ExtendStay (5A.5)', () => {
  it('offers each time with what it costs, from where the stay ends, and is accessible', async () => {
    const { container } = show();
    expect(screen.getByRole('heading', { name: 'Need more time?' })).toBeVisible();
    expect(document.body).toHaveTextContent('Stay on from 12:00 PM');
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(4);
    // The price is in the name itself, not only a description some readers drop.
    expect(
      screen.getByRole('radio', { name: 'Until 12:30 PM 30 more minutes · €1.00' }),
    ).toBeVisible();
    expect(
      screen.getByRole('radio', { name: /^Until 2:00 PM 120 more minutes · €4\.00/ }),
    ).toBeVisible();
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(/Stay on from 12:00 PM/);
    await expectNoAxeViolations(container);
  });

  it('starts on the first time that can be had, and says why another cannot', () => {
    show();
    expect(screen.getByRole('radio', { name: /^Until 12:30 PM/ })).toBeChecked();
    const closed = screen.getByRole('radio', { name: /^Until 4:00 PM/ });
    expect(closed).toBeDisabled();
    expect(closed).toHaveAccessibleName(/The parking is closed by then\./);
  });

  it('says a taken time is taken, in words', () => {
    show([option(30, 100), option(60, 200, 'taken')]);
    expect(screen.getByRole('radio', { name: /^Until 1:00 PM/ })).toHaveAccessibleName(
      /Another booking starts right after/,
    );
  });

  it('says so, with no form, when no time can be had', () => {
    show([option(30, 100, 'taken'), option(60, 200, 'taken')]);
    expect(screen.getByText(/can’t be extended now/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Extend my stay' })).not.toBeInTheDocument();
  });

  it('holds the chosen time, sending only the minutes, and goes to the booking it made', async () => {
    extend.mockResolvedValue(answer({ id: NEXT }) as never);
    show();
    await userEvent.click(screen.getByRole('radio', { name: /^Until 1:00 PM/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Extend my stay' }));
    await waitFor(() => expect(routerMock.push).toHaveBeenCalledWith(`/bookings/${NEXT}`));
    // Never which stay it carries on from, and never a price: the server finds the first and quotes the second.
    expect(extend).toHaveBeenCalledExactlyOnceWith({ path: { id: ID }, body: { minutes: 60 } });
  });

  it('ignores a second press while it works', async () => {
    let finish: (value: never) => void = () => undefined;
    extend.mockReturnValue(new Promise((resolve) => (finish = resolve)) as never);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Extend my stay' }));
    const busy = screen.getByRole('button', { name: 'Holding the time…' });
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(busy);
    expect(extend).toHaveBeenCalledOnce();
    finish(answer({ id: NEXT }) as never);
    await waitFor(() => expect(routerMock.push).toHaveBeenCalledOnce());
  });

  it.each([
    // Not "choose another space": an extension is always the same one.
    ['SPACE_TAKEN', /just taken the space after your stay\. Choose a shorter time/],
    ['LISTING_CLOSED', /can’t be booked for your stay any more/],
    ['EXTENSION_NOT_ALLOWED', /only while it is under way/],
    ['EXTENSION_EXISTS', /already been extended/],
  ])('says %s in words and lets the driver choose again', async (code, words) => {
    extend.mockResolvedValue(refusal(code, 409) as never);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Extend my stay' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(routerMock.push).not.toHaveBeenCalled();
    // The times on offer are read again, so the one refused can say why.
    expect(routerMock.refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Extend my stay' })).toBeEnabled();
  });

  it('says it is working in a status region, not only on the button', async () => {
    let finish: (value: never) => void = () => undefined;
    extend.mockReturnValue(new Promise((resolve) => (finish = resolve)) as never);
    show();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole('button', { name: 'Extend my stay' }));
    expect(screen.getByRole('status')).toHaveTextContent('Holding the time…');
    finish(answer({ id: NEXT }) as never);
    await waitFor(() => expect(routerMock.push).toHaveBeenCalledOnce());
  });

  it('names the day when the extra time runs past midnight', () => {
    // 23:00 in Athens: four more hours end the next morning.
    const late = '2026-12-10T21:00:00.000Z';
    const end = new Date(Date.parse(late) + 240 * 60_000).toISOString();
    show(
      [{ minutes: 240, end, total: { amountMinor: 800, currency: 'EUR' }, unavailable: null }],
      'en',
      late,
    );
    expect(screen.getByRole('radio', { name: /^Until Fri 3:00 AM/ })).toBeVisible();
  });

  it('has no accessibility violations in Greek, with an error showing', async () => {
    extend.mockResolvedValue(refusal('SPACE_TAKEN', 409) as never);
    const { container } = show(OPTIONS, 'el');
    await userEvent.click(screen.getByRole('button', { name: 'Παράταση στάθμευσης' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Επιλέξτε συντομότερο χρόνο/);
    await expectNoAxeViolations(container);
  });

  it('speaks Greek on a 24-hour clock', () => {
    show(OPTIONS, 'el');
    expect(screen.getByRole('heading', { name: 'Χρειάζεστε περισσότερο χρόνο;' })).toBeVisible();
    expect(
      screen.getByRole('radio', { name: /^Έως τις 12:30 30 λεπτά ακόμη · 1,00/ }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Παράταση στάθμευσης' })).toBeVisible();
  });
});
