import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '@parkfairy/auth';
import {
  type CalendarImport,
  CalendarImportInputSchema,
  CalendarImportSchema,
  ErrorResponseSchema,
  type OwnerSpaceCalendar,
  OwnerSpaceCalendarQuerySchema,
  OwnerSpaceCalendarSchema,
  type SpaceBlock,
  SpaceBlockInputSchema,
  SpaceBlockSchema,
  type SpaceCalendarFeedCreated,
  SpaceCalendarFeedCreatedSchema,
  SpaceCalendarFeedInputSchema,
} from '@parkfairy/contracts';
import type { Response } from 'express';

import { CurrentUser, Public } from '../auth/auth.decorators.js';
import { parseOrThrow } from '../common/validation.js';
import { SESSION_COOKIE_SECURITY } from '../openapi/document.js';
import { schemaRef } from '../openapi/zod-openapi.js';
import { AccountThrottlerGuard } from '../rate-limit/account-throttler.guard.js';
import { CalendarSyncService } from './calendar-sync.service.js';
import { FeedThrottlerGuard } from './feed-throttler.guard.js';

const MINUTE_MS = 60_000;
/** A person's pace, per account: adding and removing blocks, making a feed, adding a calendar. */
const WRITE_LIMIT = { default: { limit: 30, ttl: MINUTE_MS } };
/**
 * Per visiting address, a backstop only: calendar services read many people's feeds from a few
 * addresses (Google's fetchers), so the real limit is per feed (`FeedThrottlerGuard`). The secret is
 * 256 bits, and a malformed one is refused before the database: guessing is not what either is for.
 */
const FEED_LIMIT = { default: { limit: 1200, ttl: MINUTE_MS } };

/** One space's blocks, feed and imported calendars (5A.7), for whoever runs the listing. */
@ApiTags('owner')
@ApiCookieAuth(SESSION_COOKIE_SECURITY)
@ApiUnauthorizedResponse({ schema: schemaRef(ErrorResponseSchema) })
@Controller('owner/listings/:id/calendar-sync')
export class CalendarSyncController {
  constructor(private readonly sync: CalendarSyncService) {}

  @Get()
  @ApiQuery({ name: 'space', required: false, type: String })
  @ApiOkResponse({ schema: schemaRef(OwnerSpaceCalendarSchema) })
  @ApiBadRequestResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  getSpaceCalendarSync(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<OwnerSpaceCalendar> {
    const { space } = parseOrThrow(OwnerSpaceCalendarQuerySchema, query);
    return this.sync.page(user.id, id, space);
  }

  @Post('spaces/:spaceId/blocks')
  @Throttle(WRITE_LIMIT)
  @UseGuards(AccountThrottlerGuard)
  @ApiBody({ schema: schemaRef(SpaceBlockInputSchema) })
  @ApiCreatedResponse({ schema: schemaRef(SpaceBlockSchema) })
  @ApiBadRequestResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiConflictResponse({ schema: schemaRef(ErrorResponseSchema) })
  addSpaceBlock(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ): Promise<SpaceBlock> {
    return this.sync.addBlock(user.id, id, spaceId, parseOrThrow(SpaceBlockInputSchema, body));
  }

  @Delete('spaces/:spaceId/blocks/:blockId')
  @HttpCode(204)
  @Throttle(WRITE_LIMIT)
  @UseGuards(AccountThrottlerGuard)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  removeSpaceBlock(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
    @Param('blockId') blockId: string,
  ): Promise<void> {
    return this.sync.removeBlock(user.id, id, spaceId, blockId);
  }

  /** A new address for the space's feed, this once; the last one stops working. */
  @Post('spaces/:spaceId/feed')
  @Throttle(WRITE_LIMIT)
  @UseGuards(AccountThrottlerGuard)
  @Header('Cache-Control', 'private, no-store')
  @ApiBody({ schema: schemaRef(SpaceCalendarFeedInputSchema) })
  @ApiCreatedResponse({ schema: schemaRef(SpaceCalendarFeedCreatedSchema) })
  @ApiBadRequestResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  createSpaceCalendarFeed(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ): Promise<SpaceCalendarFeedCreated> {
    const { locale } = parseOrThrow(SpaceCalendarFeedInputSchema, body);
    return this.sync.createFeed(user.id, id, spaceId, locale);
  }

  @Delete('spaces/:spaceId/feed')
  @HttpCode(204)
  @Throttle(WRITE_LIMIT)
  @UseGuards(AccountThrottlerGuard)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  removeSpaceCalendarFeed(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
  ): Promise<void> {
    return this.sync.removeFeed(user.id, id, spaceId);
  }

  @Post('spaces/:spaceId/imports')
  @Throttle(WRITE_LIMIT)
  @UseGuards(AccountThrottlerGuard)
  @ApiBody({ schema: schemaRef(CalendarImportInputSchema) })
  @ApiCreatedResponse({ schema: schemaRef(CalendarImportSchema) })
  @ApiBadRequestResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiConflictResponse({ schema: schemaRef(ErrorResponseSchema) })
  addSpaceCalendarImport(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
    @Body() body: unknown,
  ): Promise<CalendarImport> {
    return this.sync.addImport(user.id, id, spaceId, parseOrThrow(CalendarImportInputSchema, body));
  }

  @Delete('spaces/:spaceId/imports/:importId')
  @HttpCode(204)
  @Throttle(WRITE_LIMIT)
  @UseGuards(AccountThrottlerGuard)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  removeSpaceCalendarImport(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
    @Param('importId') importId: string,
  ): Promise<void> {
    return this.sync.removeImport(user.id, id, spaceId, importId);
  }

  /** Fetch it again soon (the worker's next minute), unless a fetch began a few minutes ago. */
  @Post('spaces/:spaceId/imports/:importId/sync')
  @HttpCode(200)
  @Throttle(WRITE_LIMIT)
  @UseGuards(AccountThrottlerGuard)
  @ApiOkResponse({ schema: schemaRef(CalendarImportSchema) })
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiConflictResponse({ schema: schemaRef(ErrorResponseSchema) })
  syncSpaceCalendarImport(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('spaceId') spaceId: string,
    @Param('importId') importId: string,
  ): Promise<CalendarImport> {
    return this.sync.syncImport(user.id, id, spaceId, importId);
  }
}

/**
 * A space's feed, by the secret in its address (5A.7). Public, because calendar services fetch it
 * without a session; the secret is the credential, so it is kept out of logs (`redactUrl`).
 */
@ApiTags('calendar')
@Controller('calendar/feeds')
export class CalendarFeedController {
  constructor(private readonly sync: CalendarSyncService) {}

  @Public()
  @Get(':file')
  @Throttle(FEED_LIMIT)
  @UseGuards(FeedThrottlerGuard)
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Robots-Tag', 'noindex')
  @ApiProduces('text/calendar')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ schema: schemaRef(ErrorResponseSchema) })
  @ApiTooManyRequestsResponse({ schema: schemaRef(ErrorResponseSchema) })
  async getSpaceCalendarFeed(
    @Param('file') file: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const ics = file.endsWith('.ics') ? await this.sync.feed(file.slice(0, -4)) : null;
    if (ics === null) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Not Found',
        code: 'FEED_NOT_FOUND',
      });
    }
    response.type('text/calendar; charset=utf-8');
    return new StreamableFile(Buffer.from(ics, 'utf8'), { type: 'text/calendar; charset=utf-8' });
  }
}
