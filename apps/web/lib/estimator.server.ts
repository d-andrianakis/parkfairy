import 'server-only';

import { type AreaId, parseEstimateSpaces } from '@parkfairy/contracts';

import { estimateArea, type EstimateState } from '@/components/owner/earnings-estimator';

import { loadEarningsEstimate } from './api.server';

export type EstimatorSearchParams = Record<string, string | string[] | undefined>;

export interface EstimatorValues {
  area: AreaId | null;
  spaces: number;
  asked: boolean;
  estimate?: EstimateState;
}

/** The estimator's query (`?area=…&spaces=…`), and its figures once an area is asked about. */
export async function readEstimator(query: EstimatorSearchParams): Promise<EstimatorValues> {
  const area = estimateArea(query.area);
  const rawSpaces = query.spaces;
  const spaces = parseEstimateSpaces(typeof rawSpaces === 'string' ? rawSpaces : undefined);
  const asked = query.area !== undefined || rawSpaces !== undefined;
  return {
    area,
    spaces,
    asked,
    ...(area ? { estimate: await loadEarningsEstimate(area) } : {}),
  };
}
