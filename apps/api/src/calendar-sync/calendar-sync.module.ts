import { Module } from '@nestjs/common';
import { createFieldCrypto, fieldKey } from '@parkfairy/database';

import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { CALENDAR_CRYPTO } from './calendar-crypto.provider.js';
import { CalendarFeedController, CalendarSyncController } from './calendar-sync.controller.js';
import { CalendarSyncService } from './calendar-sync.service.js';

/** Calendar sync (5A.7): blocks, feeds and imported calendars. The worker does the fetching. */
@Module({
  controllers: [CalendarSyncController, CalendarFeedController],
  providers: [
    CalendarSyncService,
    {
      // Other sites' calendar addresses: a key of their own, not the tax numbers' (security review).
      provide: CALENDAR_CRYPTO,
      inject: [ENV],
      useFactory: (env: Env) =>
        createFieldCrypto(fieldKey(env.CALENDAR_URL_KEY, env.BETTER_AUTH_SECRET, 'calendar-urls')),
    },
  ],
})
export class CalendarSyncModule {}
