import { Module } from '@nestjs/common';

import { ParkingController } from './parking.controller.js';
import { ParkingService } from './parking.service.js';
import { PriceInsightsService } from './price-insights.service.js';

@Module({
  controllers: [ParkingController],
  providers: [ParkingService, PriceInsightsService],
  // Favourites list their listings as the home page does; the owner's prices step asks for a price.
  exports: [ParkingService, PriceInsightsService],
})
export class ParkingModule {}
