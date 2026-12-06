import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  CRAWLS_QUEUE_NAME,
  crawlCancelChannel,
  type CrawlJobPayload,
} from '../crawls/crawls.constants.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import type { SiteRecord } from './sites.repository.js';

export interface ScheduledCrawlJobPayload {
  siteId: string;
}

export function siteSchedulerId(siteId: string): string {
  return `site-schedule:${siteId}`;
}

@Injectable()
export class SiteSchedulerService {
  constructor(
    @InjectQueue(CRAWLS_QUEUE_NAME)
    private readonly crawlsQueue: Queue<
      CrawlJobPayload | ScheduledCrawlJobPayload
    >,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  async syncSiteSchedule(site: SiteRecord): Promise<void> {
    const schedulerId = siteSchedulerId(site.id);
    if (site.isActive && site.cronExpression) {
      await this.crawlsQueue.upsertJobScheduler(
        schedulerId,
        {
          pattern: site.cronExpression,
          tz: site.timezone,
        },
        {
          name: 'scheduled-crawl',
          data: { siteId: site.id },
          opts: { attempts: 1 },
        },
      );
      return;
    }

    await this.crawlsQueue.removeJobScheduler(schedulerId);
  }

  async removeSiteSchedule(
    siteId: string,
    activeRunningCrawlId?: string | null,
  ): Promise<void> {
    await this.crawlsQueue.removeJobScheduler(siteSchedulerId(siteId));

    if (activeRunningCrawlId && this.redis) {
      if (this.redis.status === 'wait') {
        await this.redis.connect().catch(() => undefined);
      }
      await this.redis
        .publish(crawlCancelChannel(activeRunningCrawlId), 'cancel')
        .catch(() => undefined);
    }
  }
}
