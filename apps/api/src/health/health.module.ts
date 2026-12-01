import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { HEALTH_CHECK_TIMEOUT_MS, HealthService } from './health.service.js';

@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: HEALTH_CHECK_TIMEOUT_MS,
      useValue: 2000,
    },
    HealthService,
  ],
})
export class HealthModule {}
