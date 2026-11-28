import type { ParkingListingSummary, ParkingSearchResult } from '@parkfairy/contracts';
import { expectNoAxeViolations } from '@parkfairy/ui/testing/axe';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { ListingCard } from './listing-card';

const listing: ParkingListingSummary = {
  slug: 'syntagma-square-garage',
  bookingMode: 'instant',
  name: 'Γκαράζ Πλατείας Συντάγματος',
  address: 'Όθωνος 10, Αθήνα 105 57',
  area: 'syntagma',
  contentLocale: 'el',
  hourlyRate: { amountMinor: 350, currency: 'EUR' },
  dailyMax: { amountMinor: 2500, currency: 'EUR' },
  features: ['covered', 'evCharging'],
  security: [],
  spaceCount: 12,
  spacePricesVary: false,
  coverPhoto: null,
};

const result: ParkingSearchResult = {
  ...listing,
  latitude: 37.9755,
  longitude: 23.7348,
  distanceMeters: 86,
  freeSpaces: 1,
  total: { amountMinor: 1050, currency: 'EUR' },
};

describe('ListingCard', () => {
  it('shows its pin’s number only beside the map, kept out of the link’s name', () => {
    const { container } = renderWithProviders(
      <div className="group/results" data-map="shown">
        <ListingCard listing={result} number={3} />
      </div>,
    );
    const badge = container.querySelector('[aria-hidden="true"]');
    expect(badge).toHaveTextContent('3');
    expect(badge).toHaveClass('hidden', 'group-data-[map=shown]/results:grid');
    expect(screen.getByRole('link')).toHaveAccessibleName('Γκαράζ Πλατείας Συντάγματος');
  });

  it('leaves the cover photo out of what a screen reader hears', () => {
    const photo = { key: 'a'.repeat(32), width: 1600, height: 1067, alt: 'x', color: '#112233' };
    const { container } = renderWithProviders(
      <ListingCard listing={{ ...listing, coverPhoto: photo }} />,
    );
    expect(container.querySelector('img')).toHaveAttribute('alt', '');
  });

  it('shows what the listing offers for a car’s safety, beside its features', () => {
    renderWithProviders(<ListingCard listing={{ ...result, security: ['cctv', 'gated'] }} />);
    const security = screen.getByRole('list', { name: 'Security' });
    expect(security).toHaveTextContent('CCTV');
    expect(security).toHaveTextContent('Gated entry');
    expect(screen.getByRole('list', { name: 'Features' })).toHaveTextContent('Covered');
  });

  it('says in words that a listing takes requests, and nothing for an instant one (5A.8)', () => {
    const { unmount } = renderWithProviders(
      <ListingCard listing={{ ...result, bookingMode: 'request' }} />,
    );
    expect(screen.getByText('Request to book')).toBeVisible();
    unmount();
    renderWithProviders(<ListingCard listing={{ ...result, bookingMode: 'request' }} />, {
      locale: 'el',
    });
    expect(screen.getByText('Κράτηση με αίτημα')).toBeVisible();
  });

  it('has no request label for an instant listing', () => {
    renderWithProviders(<ListingCard listing={result} />);
    expect(screen.queryByText('Request to book')).not.toBeInTheDocument();
  });

  it('says it in Greek', () => {
    renderWithProviders(<ListingCard listing={{ ...result, security: ['lit', 'gated'] }} />, {
      locale: 'el',
    });
    const security = screen.getByRole('list', { name: 'Ασφάλεια' });
    expect(security).toHaveTextContent('Φωτισμός τη νύχτα');
    expect(security).toHaveTextContent('Είσοδος με πύλη');
  });

  it('has no security list for a listing that offers none', () => {
    renderWithProviders(<ListingCard listing={result} />);
    expect(screen.queryByRole('list', { name: 'Security' })).not.toBeInTheDocument();
  });

  it('reads “from” when spaces cost different amounts', () => {
    renderWithProviders(<ListingCard listing={{ ...result, spacePricesVary: true }} />);
    expect(screen.getByText(/From €3\.50 an hour/)).toBeInTheDocument();
    expect(screen.getByText('Total from')).toBeInTheDocument();
  });

  it('links to the listing and marks the owner’s Greek text as Greek', async () => {
    const { container } = renderWithProviders(<ListingCard listing={listing} />);
    const link = screen.getByRole('link', { name: listing.name });
    expect(link).toHaveAttribute('href', '/en/parking/syntagma-square-garage');
    expect(screen.getByRole('heading', { level: 3, name: listing.name })).toHaveAttribute(
      'lang',
      'el',
    );
    expect(screen.getByText(listing.address)).toHaveAttribute('lang', 'el');
    await expectNoAxeViolations(container);
  });

  it('marks the Greek words of an English listing as Greek', async () => {
    const english = {
      ...listing,
      name: 'Syntagma Garage',
      address: 'Οδός Ερμού 10, Athens 105 63',
      contentLocale: 'en' as const,
    };
    const { container } = renderWithProviders(<ListingCard listing={english} />);
    const address = screen.getByText(/Athens 105 63/);
    expect(address).toHaveAttribute('lang', 'en');
    expect(address.querySelector('[lang="el"]')).toHaveTextContent(/^Οδός Ερμού$/);
    expect(screen.getByRole('heading', { level: 3 }).querySelector('[lang="el"]')).toBeNull();
    await expectNoAxeViolations(container);
  });

  it('summarises area, features, spaces and the hourly price', () => {
    renderWithProviders(<ListingCard listing={listing} />);
    expect(screen.getByText('Syntagma')).toBeInTheDocument();
    const features = screen.getByRole('list', { name: 'Features' });
    expect(
      within(features)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Covered', 'EV charging']);
    expect(screen.getByText(/12 spaces/)).toHaveTextContent('€3.50 per hour');
  });

  it('shows distance, free spaces and the total for a search result, in Greek', () => {
    renderWithProviders(
      <ListingCard
        listing={result}
        query={{
          startDate: '2026-11-02',
          startTime: '09:00',
          endDate: '2026-11-02',
          endTime: '12:00',
        }}
      />,
      { locale: 'el' },
    );
    // 86 m: metres (to 10 m) under a kilometre, not "0,1 χλμ.".
    expect(screen.getByText('σε απόσταση 90 μ.')).toBeInTheDocument();
    expect(screen.getByText(/1 ελεύθερη θέση/)).toBeInTheDocument();
    expect(screen.getByText('Σύνολο').nextSibling).toHaveTextContent('10,50 €');
    expect(screen.getByRole('link', { name: listing.name })).toHaveAttribute(
      'href',
      '/en/parking/syntagma-square-garage?startDate=2026-11-02&startTime=09%3A00&endDate=2026-11-02&endTime=12%3A00',
    );
  });

  it('rounds before choosing the unit: 996 m is 1 km, not 1.000 m', () => {
    renderWithProviders(<ListingCard listing={{ ...result, distanceMeters: 996 }} />, {
      locale: 'el',
    });
    expect(screen.getByText('σε απόσταση 1 χλμ.')).toBeInTheDocument();
  });
});
