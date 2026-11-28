import { AREAS, CITIES } from '@parkfairy/contracts';
import { Button } from '@parkfairy/ui/components/button';
import { Card, CardContent } from '@parkfairy/ui/components/card';
import { CalendarClock, Car, type LucideIcon, MapPinned } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { EarningsEstimator } from '@/components/owner/earnings-estimator';
import { ListingCard } from '@/components/parking/listing-card';
import { SearchForm } from '@/components/parking/search-form';
import { SearchLink } from '@/components/parking/search-link';
import { getPathname, Link } from '@/i18n/navigation';
import { localeFromParams, type LocaleParams } from '@/i18n/params';
import { loadFeaturedListings } from '@/lib/api.server';
import { type EstimatorSearchParams, readEstimator } from '@/lib/estimator.server';
import { mapboxToken } from '@/lib/maps.server';
import { defaultWindow, today } from '@/lib/search';

const STEPS: { key: 'search' | 'compare' | 'park'; icon: LucideIcon }[] = [
  { key: 'search', icon: MapPinned },
  { key: 'compare', icon: CalendarClock },
  { key: 'park', icon: Car },
];

interface HomePageProps extends LocaleParams {
  searchParams: Promise<EstimatorSearchParams>;
}

export default async function HomePage({ params, searchParams }: HomePageProps) {
  const locale = await localeFromParams(params);
  const t = await getTranslations({ locale, namespace: 'Home' });
  const tAreas = await getTranslations({ locale, namespace: 'Areas' });
  const tCities = await getTranslations({ locale, namespace: 'Cities' });
  // Together: the estimate (only when one is asked for) is no second wait.
  const [featured, estimator] = await Promise.all([
    loadFeaturedListings(),
    searchParams.then(readEstimator),
  ]);

  return (
    <div className="flex flex-col gap-16 pb-20">
      <section className="border-b bg-muted/50">
        <div className="mx-auto grid max-w-5xl gap-8 px-4 py-12 sm:py-16 lg:grid-cols-[1fr_minmax(0,28rem)] lg:items-center">
          <div className="flex flex-col gap-4">
            <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
              {t('title')}
            </h1>
            <p className="max-w-xl text-lg text-muted-foreground">{t('lead')}</p>
          </div>
          <Card>
            <CardContent>
              <h2 className="sr-only">{t('searchHeading')}</h2>
              <SearchForm
                values={{
                  area: '',
                  place: '',
                  placeLocale: '',
                  latitude: '',
                  longitude: '',
                  ...defaultWindow(),
                  features: [],
                  security: [],
                  instant: false,
                  vehicleHeight: '',
                  vehicleLength: '',
                  vehicleWidth: '',
                }}
                minDate={today()}
                addressSearch={mapboxToken() !== null}
              />
            </CardContent>
          </Card>
        </div>
      </section>

      <section aria-labelledby="areas-heading" className="mx-auto w-full max-w-5xl px-4">
        <h2 id="areas-heading" className="text-2xl font-semibold tracking-tight">
          {t('areasHeading')}
        </h2>
        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          {CITIES.map((city) => (
            <div key={city}>
              <h3 className="text-sm font-medium text-muted-foreground">{tCities(city)}</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {AREAS.filter((area) => area.city === city).map((area) => (
                  <li key={area.id}>
                    <Button asChild variant="outline" size="sm">
                      <SearchLink query={{ area: area.id }}>{tAreas(area.id)}</SearchLink>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {featured.length > 0 ? (
        <section aria-labelledby="featured-heading" className="mx-auto w-full max-w-5xl px-4">
          <h2 id="featured-heading" className="text-2xl font-semibold tracking-tight">
            {t('featuredHeading')}
          </h2>
          <p className="mt-1 text-muted-foreground">{t('featuredLead')}</p>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {featured.map((listing) => (
              <li key={listing.slug}>
                <ListingCard listing={listing} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="how-heading" className="mx-auto w-full max-w-5xl px-4">
        <h2 id="how-heading" className="text-2xl font-semibold tracking-tight">
          {t('howHeading')}
        </h2>
        <ol className="mt-6 grid gap-6 sm:grid-cols-3">
          {STEPS.map(({ key, icon: Icon }) => (
            <li key={key} className="flex flex-col gap-2">
              <span className="flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Icon className="size-5" aria-hidden />
              </span>
              <h3 className="font-semibold">{t(`steps.${key}.title`)}</h3>
              <p className="text-sm text-muted-foreground">{t(`steps.${key}.text`)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="owner-heading" className="mx-auto w-full max-w-5xl px-4">
        <Card>
          <CardContent className="flex flex-col gap-3">
            <h2 id="owner-heading" className="text-2xl font-semibold tracking-tight">
              {t('ownerHeading')}
            </h2>
            <p className="max-w-2xl text-muted-foreground">{t('ownerText')}</p>
            <div>
              <Button asChild variant="outline">
                <Link href="/owner">{t('ownerAction')}</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
        <div className="mt-6">
          <EarningsEstimator
            action={getPathname({ href: '/', locale })}
            headingLevel="h3"
            {...estimator}
          />
        </div>
      </section>

      <section aria-labelledby="account-heading" className="mx-auto w-full max-w-5xl px-4">
        <Card>
          <CardContent className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="account-heading" className="text-lg font-semibold">
                {t('accountHeading')}
              </h2>
              <p className="text-sm text-muted-foreground">{t('accountText')}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button asChild>
                <Link href="/sign-up">{t('ctaSignUp')}</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/sign-in">{t('ctaSignIn')}</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
