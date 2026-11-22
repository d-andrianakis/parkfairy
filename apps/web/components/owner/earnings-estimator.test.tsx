import type { EarningsEstimate } from '@parkfairy/contracts';
import { expectNoAxeViolations } from '@parkfairy/ui/testing/axe';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { EarningsEstimator, estimateArea } from './earnings-estimator';

const estimate: EarningsEstimate = {
  windowDays: 90,
  bookedMinutesPerDay: 150,
  hourlyRate: { amountMinor: 250, currency: 'EUR' },
  commissionBps: 1000,
};

describe('EarningsEstimator', () => {
  it('is a GET form that lands on the answer, with nothing to say before it is asked', async () => {
    const { container } = renderWithProviders(
      <EarningsEstimator action="/en" area={null} spaces={1} />,
    );
    const form = screen.getByRole('form', { name: 'What could your space earn?' });
    expect(form).toHaveAttribute('method', 'get');
    expect(form).toHaveAttribute('action', '/en#estimate');
    expect(within(form).getByLabelText('Area')).toHaveAttribute('name', 'area');
    expect(within(form).getByLabelText('Spaces you would list')).toHaveValue('1');
    expect(screen.queryByText(/a month/)).not.toBeInTheDocument();
    expect(container.querySelector('#estimate')).toBeNull();
    await expectNoAxeViolations(container);
  });

  it('shows the month, and every assumption behind it', async () => {
    const { container } = renderWithProviders(
      <EarningsEstimator action="/en" area="kolonaki" spaces={2} estimate={estimate} />,
    );
    const answer = container.querySelector<HTMLElement>('#estimate');
    expect(answer).toHaveAttribute('tabindex', '-1');
    expect(within(answer as HTMLElement).getByRole('heading')).toHaveTextContent(
      '2 spaces in Kolonaki',
    );
    // 2.5 h × 30 × €2.50 = €187.50, less 10% = €168.75 a space; two, to the euro below: €337.
    expect(answer).toHaveTextContent('About €337 a month');
    expect(answer).toHaveTextContent('From live listings in Kolonaki, over the last 90 days:');
    expect(answer).toHaveTextContent('booked for about 2.5 hours a day on average');
    expect(answer).toHaveTextContent('The typical hourly rate there is €2.50.');
    expect(answer).toHaveTextContent('Parkfairy keeps 10% of each booking');
    expect(answer).toHaveTextContent('not a promise');
    // The form keeps what was asked.
    expect(screen.getByLabelText('Area')).toHaveValue('kolonaki');
    expect(screen.getByLabelText('Spaces you would list')).toHaveValue('2');
    await expectNoAxeViolations(container);
  });

  it('says it in Greek, and under half an hour as words', async () => {
    const { container, rerender } = renderWithProviders(
      <EarningsEstimator
        action="/el/owner"
        area="ladadika"
        spaces={1}
        estimate={{ ...estimate, bookedMinutesPerDay: 60 }}
      />,
      { locale: 'el' },
    );
    const answer = () => document.querySelector('#estimate');
    expect(answer()).toHaveTextContent('Περίπου 67 € τον μήνα');
    expect(answer()).toHaveTextContent('στην περιοχή Λαδάδικα, τις τελευταίες 90 ημέρες');
    expect(answer()).toHaveTextContent('περίπου 1 ώρα την ημέρα');
    expect(answer()).toHaveTextContent('κρατά το 10%');
    await expectNoAxeViolations(container);
    rerender(
      <EarningsEstimator
        action="/el/owner"
        area="ladadika"
        spaces={1}
        estimate={{ ...estimate, bookedMinutesPerDay: 0 }}
      />,
    );
    expect(answer()).toHaveTextContent('λιγότερο από μισή ώρα την ημέρα');
  });

  it('says so when there is too little to go on, or the figures could not be read', async () => {
    const { container, rerender } = renderWithProviders(
      <EarningsEstimator action="/en" area="glyfada" spaces={1} estimate={null} />,
    );
    expect(document.querySelector('#estimate')).toHaveTextContent(
      'There aren’t enough bookings around Glyfada yet, from enough owners, to estimate earnings.',
    );
    await expectNoAxeViolations(container);
    rerender(<EarningsEstimator action="/en" area="glyfada" spaces={1} estimate="unavailable" />);
    expect(document.querySelector('#estimate')).toHaveTextContent('isn’t available right now');
    await expectNoAxeViolations(container);
  });

  it('ties “choose an area” to the field when the form came without one', async () => {
    const { container } = renderWithProviders(
      <EarningsEstimator action="/en" area={null} spaces={2} asked />,
    );
    const select = screen.getByLabelText('Area');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAccessibleDescription('Choose an area to see an estimate.');
    expect(
      screen.getByRole('region', { name: 'Choose an area to see an estimate.' }),
    ).toHaveAttribute('tabindex', '-1');
    await expectNoAxeViolations(container);
  });
});

describe('estimateArea', () => {
  it('takes a known area only', () => {
    expect(estimateArea('kolonaki')).toBe('kolonaki');
    expect(estimateArea('atlantis')).toBeNull();
    expect(estimateArea(['kolonaki', 'glyfada'])).toBeNull();
    expect(estimateArea(undefined)).toBeNull();
  });
});
