import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  AREA_IDS,
  EarningsEstimateQuerySchema,
  type EarningsEstimateResponse,
  EarningsEstimateResponseSchema,
  ErrorResponseSchema,
  type FeaturedParkingResponse,
  FeaturedParkingResponseSchema,
  isListingSlug,
  PARKING_FEATURES,
  type ParkingListingDetail,
  ParkingListingDetailSchema,
  ParkingListingQuerySchema,
  ParkingSearchQuerySchema,
  type ParkingSearchResponse,
  ParkingSearchResponseSchema,
  SECURITY_FEATURES,
} from '@parkfairy/contracts';

import { Public } from '../auth/auth.decorators.js';
import { parseOrThrow } from '../common/validation.js';
import { schemaRef } from '../openapi/zod-openapi.js';
import { ParkingService } from './parking.service.js';
import { PriceInsightsService } from './price-insights.service.js';

const WINDOW_DOC = 'Instant (UTC, ISO 8601) on a half hour.';

/**
 * Public catalogue: anyone may browse and search published listings without an account.
 * `@Public()` sits on each route, not the class, so a route added later is protected unless
 * it opts out explicitly.
 */
@ApiTags('parking')
@Controller('parking')
export class ParkingController {
  constructor(
    private readonly parking: ParkingService,
    private readonly insights: PriceInsightsService,
  ) {}

  @Get('featured')
  @Public()
  @ApiOkResponse({ schema: schemaRef(FeaturedParkingResponseSchema) })
  async getFeaturedParking(): Promise<FeaturedParkingResponse> {
    return FeaturedParkingResponseSchema.parse({ listings: await this.parking.featured() });
  }

  /**
   * What an area's spaces earned, on average, for the landing pages' estimator (5A.6). Aggregated
   * over enough listings and owners that no one's own figures come out; cached an hour per area.
   * Before `:slug`, which would otherwise take the path.
   */
  @Get('earnings-estimate')
  @Public()
  @ApiQuery({ name: 'area', required: true, enum: AREA_IDS })
  @ApiOkResponse({ schema: schemaRef(EarningsEstimateResponseSchema) })
  @ApiBadRequestResponse({ schema: schemaRef(ErrorResponseSchema) })
  async getEarningsEstimate(@Query() rawQuery: unknown): Promise<EarningsEstimateResponse> {
    const { area } = parseOrThrow(EarningsEstimateQuerySchema, rawQuery);
    return EarningsEstimateResponseSchema.parse({ estimate: await this.insights.estimate(area) });
  }

  @Get('search')
  @Public()
  @ApiQuery({ name: 'area', required: false, enum: AREA_IDS })
  @ApiQuery({ name: 'latitude', required: false, type: Number })
  @ApiQuery({ name: 'longitude', required: false, type: Number })
  @ApiQuery({ name: 'start', required: true, type: String, description: WINDOW_DOC })
  @ApiQuery({ name: 'end', required: true, type: String, description: WINDOW_DOC })
  @ApiQuery({
    name: 'features',
    required: false,
    enum: PARKING_FEATURES,
    isArray: true,
    description: 'Repeat the key, or comma-separate. One free space must have all of them.',
  })
  @ApiQuery({
    name: 'security',
    required: false,
    enum: SECURITY_FEATURES,
    isArray: true,
    description: 'Repeat the key, or comma-separate. The listing must have all of them.',
  })
  @ApiQuery({
    name: 'vehicleHeightCm',
    required: false,
    type: Number,
    description: 'Leaves out spaces whose stated height limit is lower. No stated limit fits.',
  })
  @ApiQuery({ name: 'vehicleLengthCm', required: false, type: Number })
  @ApiQuery({ name: 'vehicleWidthCm', required: false, type: Number })
  @ApiOkResponse({ schema: schemaRef(ParkingSearchResponseSchema) })
  @ApiBadRequestResponse({ schema: schemaRef(ErrorResponseSchema) })
  async searchParking(@Query() rawQuery: unknown): Promise<ParkingSearchResponse> {
    const query = parseOrThrow(ParkingSearchQuerySchema, rawQuery);
    return ParkingSearchResponseSchema.parse({
      start: new Date(query.start).toISOString(),
      end: new Date(query.end).toISOString(),
      results: await this.parking.search(query),
    });
  }

  @Get(':slug')
  @Public()
  @ApiParam({ name: 'slug', type: String })
  @ApiQuery({ name: 'start', required: false, type: String, description: WINDOW_DOC })
  @ApiQuery({ name: 'end', required: false, type: String, description: WINDOW_DOC })
  @ApiOkResponse({ schema: schemaRef(ParkingListingDetailSchema) })
  @ApiBadRequestResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  async getParkingListing(
    @Param('slug') slug: string,
    @Query() rawQuery: unknown,
  ): Promise<ParkingListingDetail> {
    const query = parseOrThrow(ParkingListingQuerySchema, rawQuery);
    const window =
      query.start && query.end
        ? { start: new Date(query.start), end: new Date(query.end) }
        : undefined;
    const listing = isListingSlug(slug) ? await this.parking.findBySlug(slug, window) : null;
    if (!listing) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Not Found',
        code: 'LISTING_NOT_FOUND',
      });
    }
    return listing;
  }
}
