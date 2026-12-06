import { EventEmitter } from 'node:events';
import type { Job, Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { ChannelsRepository } from '../channels/channels.repository.js';
import type { EnvConfig } from '../config/env.js';
import type { Fetcher } from '../crawler/fetcher.interface.js';
import type { FetcherFactory } from '../crawler/fetcher-factory.js';
import type { NotificationJobPayload } from '../notifications/notifications.constants.js';
import type { SiteRecord } from '../sites/sites.repository.js';
import type { SitesRepository } from '../sites/sites.repository.js';
import type { CrawlEventsService } from './crawl-events.service.js';
import { CrawlProcessor } from './crawl.processor.js';
import type { CrawlRetentionService } from './crawl-retention.service.js';
import {
  crawlCancelChannel,
  type CrawlJobPayload,
} from './crawls.constants.js';
import {
  CrawlAlreadyActiveError,
  type CrawlsRepository,
} from './crawls.repository.js';
import type { CrawlRunRecord } from './crawls.schemas.js';

function makeConfig(): EnvConfig {
  return {
    NODE_ENV: 'test',
    PORT: 3000,
    DATABASE_URL: 'postgresql://localhost:5432/linkguard',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'a'.repeat(32),
    JWT_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_SECONDS: 604800,
    ENCRYPTION_KEY: '0'.repeat(64),
    ADMIN_EMAIL: 'admin@linkguard.local',
    ADMIN_PASSWORD: 'strong-password-123',
    TRUST_PROXY: false,
    COOKIE_SECURE: 'auto',
    PLAYWRIGHT_ENABLED: false,
    ALLOW_PRIVATE_NETWORKS: true,
  };
}

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const now = new Date('2026-12-05T00:00:00.000Z');
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Docs',
    startUrl: 'https://docs.example.com/',
    fetcherType: 'http',
    cronExpression: null,
    timezone: 'UTC',
    maxDepth: 2,
    maxPages: 10,
    concurrency: 2,
    requestTimeoutMs: 5000,
    respectRobotsTxt: false,
    retentionCount: 10,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeRun(overrides: Partial<CrawlRunRecord> = {}): CrawlRunRecord {
  const now = new Date('2026-12-05T00:00:00.000Z');
  return {
    id: '22222222-2222-4222-8222-222222222222',
    siteId: '11111111-1111-4111-8111-111111111111',
    trigger: 'manual',
    status: 'queued',
    bullJobId: 'job-1',
    totalUrls: 0,
    healthyCount: 0,
    warningCount: 0,
    brokenCount: 0,
    graphPrunedAt: null,
    startedAt: null,
    finishedAt: null,
    errorMessage: null,
    createdAt: now,
    ...overrides,
  };
}

class FakeRedisSubscriber extends EventEmitter {
  connect = vi.fn().mockResolvedValue(undefined);
  subscribe = vi.fn().mockResolvedValue(1);
  unsubscribe = vi.fn().mockResolvedValue(0);
  quit = vi.fn().mockResolvedValue('OK');
  disconnect = vi.fn();
}

function makeRedisMock(subscriber: FakeRedisSubscriber): Redis {
  return {
    duplicate: vi.fn().mockReturnValue(subscriber),
  } as unknown as Redis;
}

function makeCrawlsRepoMock(run: CrawlRunRecord) {
  let nodeSeq = 0;
  const createQueuedRun = vi.fn().mockResolvedValue(run);
  const attachBullJobId = vi.fn().mockResolvedValue(run);
  const findById = vi.fn().mockResolvedValue(run);
  const markRunning = vi.fn().mockResolvedValue({ ...run, status: 'running' });
  const upsertNode = vi
    .fn()
    .mockImplementation(async () => `node-${++nodeSeq}`);
  const upsertEdge = vi.fn().mockResolvedValue('edge-1');
  const markCompleted = vi
    .fn()
    .mockResolvedValue({ ...run, status: 'completed' });
  const markCancelled = vi
    .fn()
    .mockResolvedValue({ ...run, status: 'cancelled' });
  const markFailed = vi.fn().mockResolvedValue({ ...run, status: 'failed' });

  const repo = {
    createQueuedRun,
    attachBullJobId,
    findById,
    markRunning,
    upsertNode,
    upsertEdge,
    markCompleted,
    markCancelled,
    markFailed,
  } as unknown as CrawlsRepository;

  return {
    repo,
    createQueuedRun,
    attachBullJobId,
    findById,
    markRunning,
    upsertNode,
    upsertEdge,
    markCompleted,
    markCancelled,
    markFailed,
  };
}

describe('CrawlProcessor', () => {
  it('executes BfsCrawler, persists nodes and edges, marks run completed, and closes fetcher', async () => {
    const run = makeRun();
    const site = makeSite();
    const subscriber = new FakeRedisSubscriber();
    const { repo, markRunning, upsertNode, upsertEdge, markCompleted } =
      makeCrawlsRepoMock(run);

    const sitesRepo = {
      findById: vi.fn().mockResolvedValue(site),
    } as unknown as SitesRepository;

    const closeFetcher = vi.fn().mockResolvedValue(undefined);
    const mockFetcher: Fetcher = {
      fetch: vi.fn(async (url: string) => {
        if (url === 'https://docs.example.com/') {
          return {
            finalUrl: url,
            statusCode: 200,
            healthStatus: 'healthy' as const,
            responseTimeMs: 10,
            errorReason: null,
            title: 'Home',
            links: [
              { url: 'https://docs.example.com/guide', anchorText: 'Guide' },
            ],
          };
        }
        return {
          finalUrl: url,
          statusCode: 404,
          healthStatus: 'broken' as const,
          responseTimeMs: 15,
          errorReason: 'HTTP_404',
          title: null,
          links: [],
        };
      }),
      close: closeFetcher,
    };

    const fetcherFactory = {
      create: vi.fn().mockReturnValue(mockFetcher),
    } as unknown as FetcherFactory;

    const publishEvent = vi.fn().mockResolvedValue(undefined);
    const eventsService = {
      publish: publishEvent,
    } as unknown as CrawlEventsService;

    const processor = new CrawlProcessor(
      repo,
      sitesRepo,
      makeConfig(),
      makeRedisMock(subscriber),
      fetcherFactory,
      undefined,
      eventsService,
    );

    await processor.process({
      data: { crawlRunId: run.id },
    } as Job<CrawlJobPayload>);

    expect(publishEvent).toHaveBeenCalledWith(
      run.id,
      expect.objectContaining({ type: 'node:checked' }),
    );
    expect(publishEvent).toHaveBeenCalledWith(
      run.id,
      expect.objectContaining({ type: 'edge:discovered' }),
    );
    expect(publishEvent).toHaveBeenCalledWith(
      run.id,
      expect.objectContaining({ type: 'run:finished' }),
    );

    expect(subscriber.subscribe).toHaveBeenCalledWith(
      crawlCancelChannel(run.id),
    );
    expect(markRunning).toHaveBeenCalledWith(run.id);
    expect(upsertNode).toHaveBeenCalledTimes(2);
    expect(upsertEdge).toHaveBeenCalledWith(
      run.id,
      'node-1',
      'node-2',
      'Guide',
    );
    expect(markCompleted).toHaveBeenCalledWith(run.id, {
      totalUrls: 2,
      healthyCount: 1,
      warningCount: 0,
      brokenCount: 1,
    });
    expect(closeFetcher).toHaveBeenCalledTimes(1);
    expect(subscriber.unsubscribe).toHaveBeenCalledWith(
      crawlCancelChannel(run.id),
    );
    expect(subscriber.quit).toHaveBeenCalledTimes(1);
  });

  it('aborts crawl and marks run cancelled when Redis cancel channel receives a message', async () => {
    const run = makeRun();
    const site = makeSite({ concurrency: 1 });
    const subscriber = new FakeRedisSubscriber();
    const { repo, markCancelled, markCompleted } = makeCrawlsRepoMock(run);

    const sitesRepo = {
      findById: vi.fn().mockResolvedValue(site),
    } as unknown as SitesRepository;

    const mockFetcher: Fetcher = {
      fetch: vi.fn(async (url, req) => {
        if (url === 'https://docs.example.com/') {
          return {
            finalUrl: url,
            statusCode: 200,
            healthStatus: 'healthy' as const,
            responseTimeMs: 5,
            errorReason: null,
            title: 'Home',
            links: [
              { url: 'https://docs.example.com/slow', anchorText: 'Slow' },
            ],
          };
        }
        await new Promise<void>((resolve) => {
          req.signal?.addEventListener('abort', () => resolve(), {
            once: true,
          });
          subscriber.emit('message', crawlCancelChannel(run.id), 'cancel');
        });
        return {
          finalUrl: url,
          statusCode: null,
          healthStatus: 'broken' as const,
          responseTimeMs: 1,
          errorReason: 'TIMEOUT',
          title: null,
          links: [],
        };
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const fetcherFactory = {
      create: vi.fn().mockReturnValue(mockFetcher),
    } as unknown as FetcherFactory;

    const publishEvent = vi.fn().mockResolvedValue(undefined);
    const eventsService = {
      publish: publishEvent,
    } as unknown as CrawlEventsService;

    const processor = new CrawlProcessor(
      repo,
      sitesRepo,
      makeConfig(),
      makeRedisMock(subscriber),
      fetcherFactory,
      undefined,
      eventsService,
    );

    await processor.process({
      data: { crawlRunId: run.id },
    } as Job<CrawlJobPayload>);

    expect(publishEvent).toHaveBeenCalledWith(
      run.id,
      expect.objectContaining({ type: 'node:checked' }),
    );
    expect(publishEvent).toHaveBeenCalledWith(
      run.id,
      expect.objectContaining({ type: 'run:finished' }),
    );

    expect(markCancelled).toHaveBeenCalledWith(run.id, {
      totalUrls: 1,
      healthyCount: 1,
      warningCount: 0,
      brokenCount: 0,
    });
    expect(markCompleted).not.toHaveBeenCalled();
  });

  it('marks run failed and closes resources when an unexpected error occurs', async () => {
    const run = makeRun();
    const site = makeSite();
    const subscriber = new FakeRedisSubscriber();
    const { repo, markFailed } = makeCrawlsRepoMock(run);

    const sitesRepo = {
      findById: vi.fn().mockResolvedValue(site),
    } as unknown as SitesRepository;

    const fetcherFactory = {
      create: vi.fn().mockImplementation(() => {
        throw new Error('Playwright disabled');
      }),
    } as unknown as FetcherFactory;

    const publishEvent = vi.fn().mockResolvedValue(undefined);
    const eventsService = {
      publish: publishEvent,
    } as unknown as CrawlEventsService;

    const processor = new CrawlProcessor(
      repo,
      sitesRepo,
      makeConfig(),
      makeRedisMock(subscriber),
      fetcherFactory,
      undefined,
      eventsService,
    );

    await processor.process({
      data: { crawlRunId: run.id },
    } as Job<CrawlJobPayload>);

    expect(publishEvent).toHaveBeenCalledWith(
      run.id,
      expect.objectContaining({ type: 'run:finished' }),
    );

    expect(markFailed).toHaveBeenCalledWith(run.id, 'Playwright disabled');
    expect(subscriber.quit).toHaveBeenCalledTimes(1);
  });

  it('creates a scheduled run and completes crawl when triggered by job scheduler', async () => {
    const run = makeRun({ trigger: 'scheduled' });
    const site = makeSite({ cronExpression: '0 */6 * * *', isActive: true });
    const subscriber = new FakeRedisSubscriber();
    const { repo, createQueuedRun, attachBullJobId, markCompleted } =
      makeCrawlsRepoMock(run);

    const sitesRepo = {
      findById: vi.fn().mockResolvedValue(site),
    } as unknown as SitesRepository;

    const mockFetcher: Fetcher = {
      fetch: vi.fn().mockResolvedValue({
        finalUrl: site.startUrl,
        statusCode: 200,
        healthStatus: 'healthy' as const,
        responseTimeMs: 5,
        errorReason: null,
        title: 'Home',
        links: [],
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const fetcherFactory = {
      create: vi.fn().mockReturnValue(mockFetcher),
    } as unknown as FetcherFactory;

    const pruneSiteRuns = vi.fn().mockResolvedValue(1);
    const retentionService = {
      pruneSiteRuns,
    } as unknown as CrawlRetentionService;

    const processor = new CrawlProcessor(
      repo,
      sitesRepo,
      makeConfig(),
      makeRedisMock(subscriber),
      fetcherFactory,
      retentionService,
    );

    await processor.process({
      id: 'repeat-job-1',
      data: { siteId: site.id },
    } as Job<CrawlJobPayload>);

    expect(createQueuedRun).toHaveBeenCalledWith(site.id, 'scheduled');
    expect(attachBullJobId).toHaveBeenCalledWith(run.id, 'repeat-job-1');
    expect(markCompleted).toHaveBeenCalledWith(run.id, {
      totalUrls: 1,
      healthyCount: 1,
      warningCount: 0,
      brokenCount: 0,
    });
    expect(pruneSiteRuns).toHaveBeenCalledWith(site.id, site.retentionCount);
  });

  it('skips scheduled crawl gracefully when active crawl conflict or inactive site exists', async () => {
    const run = makeRun({ trigger: 'scheduled' });
    const activeSite = makeSite({
      cronExpression: '0 */6 * * *',
      isActive: true,
    });
    const subscriber = new FakeRedisSubscriber();
    const deps1 = makeCrawlsRepoMock(run);
    deps1.createQueuedRun.mockRejectedValue(
      new CrawlAlreadyActiveError(activeSite.id),
    );

    const processor1 = new CrawlProcessor(
      deps1.repo,
      {
        findById: vi.fn().mockResolvedValue(activeSite),
      } as unknown as SitesRepository,
      makeConfig(),
      makeRedisMock(subscriber),
      { create: vi.fn() } as unknown as FetcherFactory,
    );

    await expect(
      processor1.process({
        data: { siteId: activeSite.id },
      } as Job<CrawlJobPayload>),
    ).resolves.toBeUndefined();
    expect(deps1.markRunning).not.toHaveBeenCalled();

    const deps2 = makeCrawlsRepoMock(run);
    const processor2 = new CrawlProcessor(
      deps2.repo,
      {
        findById: vi.fn().mockResolvedValue(makeSite({ isActive: false })),
      } as unknown as SitesRepository,
      makeConfig(),
      makeRedisMock(subscriber),
      { create: vi.fn() } as unknown as FetcherFactory,
    );

    await expect(
      processor2.process({
        data: { siteId: activeSite.id },
      } as Job<CrawlJobPayload>),
    ).resolves.toBeUndefined();
    expect(deps2.createQueuedRun).not.toHaveBeenCalled();
  });

  it('enqueues notification jobs with exponential backoff when brokenCount >= 1 and skips when 0', async () => {
    const brokenRun = makeRun({
      brokenCount: 1,
      totalUrls: 2,
      healthyCount: 1,
    });
    const site = makeSite();
    const subscriber = new FakeRedisSubscriber();
    const deps1 = makeCrawlsRepoMock(brokenRun);
    deps1.markCompleted.mockResolvedValue({
      ...brokenRun,
      status: 'completed',
    });
    const findTopBrokenLinksByRunId = vi.fn().mockResolvedValue([
      {
        url: 'https://docs.example.com/missing',
        errorReason: 'HTTP_404',
        statusCode: 404,
        referrers: ['https://docs.example.com/'],
      },
    ]);
    Object.assign(deps1.repo, { findTopBrokenLinksByRunId });

    const findEnabledBySiteId = vi
      .fn()
      .mockResolvedValue([{ id: 'channel-a' }, { id: 'channel-b' }]);
    const channelsRepo = {
      findEnabledBySiteId,
    } as unknown as ChannelsRepository;
    const addNotification = vi.fn().mockResolvedValue({ id: 'notif-1' });
    const notificationsQueue = {
      add: addNotification,
    } as unknown as Queue<NotificationJobPayload>;

    const brokenFetcher: Fetcher = {
      fetch: vi.fn(async (url: string) =>
        url === 'https://docs.example.com/'
          ? {
              finalUrl: url,
              statusCode: 200,
              healthStatus: 'healthy' as const,
              responseTimeMs: 5,
              errorReason: null,
              title: 'Home',
              links: [
                { url: 'https://docs.example.com/missing', anchorText: 'Dead' },
              ],
            }
          : {
              finalUrl: url,
              statusCode: 404,
              healthStatus: 'broken' as const,
              responseTimeMs: 5,
              errorReason: 'HTTP_404',
              title: null,
              links: [],
            },
      ),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const processor1 = new CrawlProcessor(
      deps1.repo,
      {
        findById: vi.fn().mockResolvedValue(site),
      } as unknown as SitesRepository,
      makeConfig(),
      makeRedisMock(subscriber),
      {
        create: vi.fn().mockReturnValue(brokenFetcher),
      } as unknown as FetcherFactory,
      undefined,
      undefined,
      channelsRepo,
      notificationsQueue,
    );

    await processor1.process({
      data: { crawlRunId: brokenRun.id },
    } as Job<CrawlJobPayload>);

    expect(addNotification).toHaveBeenCalledTimes(2);
    expect(addNotification).toHaveBeenCalledWith(
      'deliver-alert',
      expect.objectContaining({
        channelId: 'channel-a',
        payload: expect.objectContaining({
          crawlRunId: brokenRun.id,
          brokenCount: 1,
        }),
      }),
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      },
    );

    const healthyRun = makeRun({
      brokenCount: 0,
      totalUrls: 1,
      healthyCount: 1,
    });
    const deps2 = makeCrawlsRepoMock(healthyRun);
    deps2.markCompleted.mockResolvedValue({
      ...healthyRun,
      status: 'completed',
    });
    const addHealthy = vi.fn();
    const healthyFetcher: Fetcher = {
      fetch: vi.fn().mockResolvedValue({
        finalUrl: site.startUrl,
        statusCode: 200,
        healthStatus: 'healthy' as const,
        responseTimeMs: 5,
        errorReason: null,
        title: 'Home',
        links: [],
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const processor2 = new CrawlProcessor(
      deps2.repo,
      {
        findById: vi.fn().mockResolvedValue(site),
      } as unknown as SitesRepository,
      makeConfig(),
      makeRedisMock(new FakeRedisSubscriber()),
      {
        create: vi.fn().mockReturnValue(healthyFetcher),
      } as unknown as FetcherFactory,
      undefined,
      undefined,
      channelsRepo,
      { add: addHealthy } as unknown as Queue<NotificationJobPayload>,
    );

    await processor2.process({
      data: { crawlRunId: healthyRun.id },
    } as Job<CrawlJobPayload>);

    expect(addHealthy).not.toHaveBeenCalled();
  });
});
