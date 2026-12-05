import { BullModule } from '@nestjs/bullmq';
import { forwardRef, Module } from '@nestjs/common';
import { SitesModule } from '../sites/sites.module.js';
import { CrawlProcessor } from './crawl.processor.js';
import { CRAWLS_QUEUE_NAME } from './crawls.constants.js';
import { CrawlsController } from './crawls.controller.js';
import { CrawlsRepository } from './crawls.repository.js';
import { CrawlsService } from './crawls.service.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: CRAWLS_QUEUE_NAME }),
    forwardRef(() => SitesModule),
  ],
  controllers: [CrawlsController],
  providers: [CrawlsRepository, CrawlsService, CrawlProcessor],
  exports: [CrawlsRepository, CrawlsService, BullModule],
})
export class CrawlsModule {}
