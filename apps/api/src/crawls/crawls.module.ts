import { BullModule } from '@nestjs/bullmq';
import { forwardRef, Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SitesModule } from '../sites/sites.module.js';
import { CrawlEventsService } from './crawl-events.service.js';
import { CrawlProcessor } from './crawl.processor.js';
import { CrawlRetentionService } from './crawl-retention.service.js';
import { CRAWLS_QUEUE_NAME } from './crawls.constants.js';
import { CrawlsController } from './crawls.controller.js';
import { CrawlsRepository } from './crawls.repository.js';
import { CrawlsService } from './crawls.service.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: CRAWLS_QUEUE_NAME }),
    forwardRef(() => SitesModule),
    ChannelsModule,
    NotificationsModule,
  ],
  controllers: [CrawlsController],
  providers: [
    CrawlsRepository,
    CrawlsService,
    CrawlRetentionService,
    CrawlEventsService,
    CrawlProcessor,
  ],
  exports: [
    CrawlsRepository,
    CrawlsService,
    CrawlRetentionService,
    CrawlEventsService,
    BullModule,
  ],
})
export class CrawlsModule {}
