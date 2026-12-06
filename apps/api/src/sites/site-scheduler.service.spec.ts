import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import {
  type CrawlJobPayload,
  crawlCancelChannel,
} from '../crawls/crawls.constants.js';
import {
  type ScheduledCrawlJobPayload,
  SiteSchedulerService,
} from './site-scheduler.service.js';
import type { SiteRecord } from './sites.repository.js';

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const now = new Date('2026-12-06T00:00:00.000Z');
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Docs',
    startUrl: 'https://docs.example.com/',
    fetcherType: 'http',
    cronExpression: '0 */6 * * *',
    timezone: 'America/New_York',
    maxDepth: 3,
    maxPages: 200,
    concurrency: 5,
    requestTimeoutMs: 10000,
    respectRobotsTxt: true,
    retentionCount: 10,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('SiteSchedulerService', () => {
  it('upserts a BullMQ job scheduler when site is active with cronExpression', async () => {
    const upsertJobScheduler = vi.fn().mockResolvedValue(undefined);
    const removeJobScheduler = vi.fn().mockResolvedValue(true);
    const crawlsQueue = {
      upsertJobScheduler,
      removeJobScheduler,
    } as unknown as Queue<CrawlJobPayload | ScheduledCrawlJobPayload>;

    const service = new SiteSchedulerService(crawlsQueue);
    const site = makeSite();

    await service.syncSiteSchedule(site);

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      `site-schedule:${site.id}`,
      {
        pattern: '0 */6 * * *',
        tz: 'America/New_York',
      },
      {
        name: 'scheduled-crawl',
        data: { siteId: site.id },
        opts: { attempts: 1 },
      },
    );
    expect(removeJobScheduler).not.toHaveBeenCalled();
  });

  it('removes the job scheduler when cronExpression is null or site is inactive', async () => {
    const upsertJobScheduler = vi.fn().mockResolvedValue(undefined);
    const removeJobScheduler = vi.fn().mockResolvedValue(true);
    const crawlsQueue = {
      upsertJobScheduler,
      removeJobScheduler,
    } as unknown as Queue<CrawlJobPayload | ScheduledCrawlJobPayload>;

    const service = new SiteSchedulerService(crawlsQueue);

    await service.syncSiteSchedule(makeSite({ cronExpression: null }));
    await service.syncSiteSchedule(makeSite({ isActive: false }));

    expect(upsertJobScheduler).not.toHaveBeenCalled();
    expect(removeJobScheduler).toHaveBeenCalledTimes(2);
    expect(removeJobScheduler).toHaveBeenCalledWith(
      'site-schedule:11111111-1111-4111-8111-111111111111',
    );
  });

  it('removes scheduler and publishes cancel signal when deleting an active crawl', async () => {
    const removeJobScheduler = vi.fn().mockResolvedValue(true);
    const crawlsQueue = {
      removeJobScheduler,
    } as unknown as Queue<CrawlJobPayload | ScheduledCrawlJobPayload>;

    const publish = vi.fn().mockResolvedValue(1);
    const redis = {
      status: 'ready',
      publish,
    } as unknown as Redis;

    const service = new SiteSchedulerService(crawlsQueue, redis);
    await service.removeSiteSchedule(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    );

    expect(removeJobScheduler).toHaveBeenCalledWith(
      'site-schedule:11111111-1111-4111-8111-111111111111',
    );
    expect(publish).toHaveBeenCalledWith(
      crawlCancelChannel('22222222-2222-4222-8222-222222222222'),
      'cancel',
    );
  });
});
