import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { SitesModule } from '../sites/sites.module.js';
import { CrawlProcessor } from './crawl.processor.js';
import { CRAWLS_QUEUE_NAME } from './crawls.constants.js';
import { CrawlsRepository } from './crawls.repository.js';

@Module({
  imports: [BullModule.registerQueue({ name: CRAWLS_QUEUE_NAME }), SitesModule],
  providers: [CrawlsRepository, CrawlProcessor],
  exports: [CrawlsRepository, BullModule],
})
export class CrawlsModule {}
