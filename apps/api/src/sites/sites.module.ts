import { forwardRef, Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module.js';
import { CrawlsModule } from '../crawls/crawls.module.js';
import { SiteSchedulerService } from './site-scheduler.service.js';
import { SitesController } from './sites.controller.js';
import { SitesRepository } from './sites.repository.js';
import { SitesService } from './sites.service.js';

@Module({
  imports: [ChannelsModule, forwardRef(() => CrawlsModule)],
  controllers: [SitesController],
  providers: [SitesRepository, SitesService, SiteSchedulerService],
  exports: [SitesRepository, SitesService, SiteSchedulerService],
})
export class SitesModule {}
