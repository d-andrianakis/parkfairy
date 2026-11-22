'use client';

import {
  type AreaId,
  PRICE_SUGGESTION_RADIUS_METERS,
  type PriceSuggestion,
} from '@parkfairy/contracts';
import { Button } from '@parkfairy/ui/components/button';
import { Lightbulb } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';

import { WRAPPING_BUTTON } from '@/lib/wrapping-button';

/**
 * What live listings nearby charge (5A.6), with a press to copy it into the fields. Nothing is
 * applied by itself, and nothing is saved until the owner saves the step.
 */
export function PriceSuggestionBox({
  suggestion,
  areaId,
  onUse,
}: {
  suggestion: PriceSuggestion;
  areaId: AreaId | null;
  /** Fills the fields; the form says what it filled in. */
  onUse: (suggestion: PriceSuggestion) => void;
}) {
  const t = useTranslations('Owner.prices');
  const tAreas = useTranslations('Areas');
  const format = useFormatter();
  const money = ({ amountMinor, currency }: PriceSuggestion['hourlyRate']) =>
    format.number(amountMinor / 100, { style: 'currency', currency });
  const facts = {
    listings: suggestion.listings,
    hourly: money(suggestion.hourlyRate),
    cap: suggestion.dailyMax ? 'yes' : 'no',
    daily: suggestion.dailyMax ? money(suggestion.dailyMax) : '',
  };

  return (
    <section
      aria-labelledby="price-suggestion-heading"
      className="grid gap-2 rounded-lg border bg-muted/40 p-4"
    >
      {/* Names the region, but no heading: one would seem to hold the whole form below it. */}
      <p id="price-suggestion-heading" className="flex items-center gap-2 font-medium">
        <Lightbulb aria-hidden className="size-4 shrink-0" />
        {t('suggestionHeading')}
      </p>
      <p className="text-sm">
        {/* One sentence each way, the cap inside it: never two messages joined in code. */}
        {suggestion.basis === 'area' && areaId
          ? t('suggestionArea', { ...facts, area: tAreas(areaId) })
          : t('suggestionNearby', {
              ...facts,
              distance: format.number(PRICE_SUGGESTION_RADIUS_METERS / 1000, {
                style: 'unit',
                unit: 'kilometer',
              }),
            })}
      </p>
      <p className="text-sm text-muted-foreground">{t('suggestionNote')}</p>
      <div>
        <Button
          type="button"
          variant="outline"
          className={WRAPPING_BUTTON}
          onClick={() => onUse(suggestion)}
        >
          {t('useSuggestion', { cap: suggestion.dailyMax ? 'yes' : 'no' })}
        </Button>
      </div>
    </section>
  );
}
