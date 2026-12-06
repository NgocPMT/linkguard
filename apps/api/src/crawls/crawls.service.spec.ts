import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { SiteRecord, SitesRepository } from '../sites/sites.repository.js';
import {
  crawlCancelChannel,
  type CrawlJobPayload,
} from './crawls.constants.js';
import {
  CrawlAlreadyActiveError,
  type CrawlsRepository,
} from './crawls.repository.js';
import type { CrawlRunRecord } from './crawls.schemas.js';
import { CrawlsService } from './crawls.service.js';

function makeSite(id = '11111111-1111-4111-8111-111111111111'): SiteRecord {
  const now = new Date('2026-12-05T00:00:00.000Z');
  return {
    id,
    name: 'Docs',
    startUrl: 'https://docs.example.com/',
    fetcherType: 'http',
    cronExpression: null,
    timezone: 'UTC',
    maxDepth: 3,
    maxPages: 200,
    concurrency: 5,
    requestTimeoutMs: 10000,
    respectRobotsTxt: true,
    retentionCount: 10,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

function makeRun(overrides: Partial<CrawlRunRecord> = {}): CrawlRunRecord {
  const now = new Date('2026-12-05T00:00:00.000Z');
  return {
    id: '22222222-2222-4222-8222-222222222222',
    siteId: '11111111-1111-4111-8111-111111111111',
    trigger: 'manual',
    status: 'queued',
    bullJobId: null,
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

function makeDeps() {
  const createQueuedRun = vi.fn();
  const attachBullJobId = vi.fn();
  const markFailed = vi.fn();
  const transitionQueuedToCancelled = vi.fn();
  const findRunById = vi.fn();
  const findRunsBySiteId = vi.fn();
  const findGraphByRunId = vi.fn();

  const crawlsRepo = {
    createQueuedRun,
    attachBullJobId,
    markFailed,
    transitionQueuedToCancelled,
    findById: findRunById,
    findBySiteId: findRunsBySiteId,
    findGraphByRunId,
  } as unknown as CrawlsRepository;

  const findSiteById = vi.fn();
  const sitesRepo = {
    findById: findSiteById,
  } as unknown as SitesRepository;

  const addJob = vi.fn();
  const removeJob = vi.fn();
  const crawlsQueue = {
    add: addJob,
    remove: removeJob,
  } as unknown as Queue<CrawlJobPayload>;

  const publish = vi.fn().mockResolvedValue(1);
  const connect = vi.fn().mockResolvedValue(undefined);
  const redis = {
    status: 'ready',
    connect,
    publish,
  } as unknown as Redis;

  const service = new CrawlsService(crawlsRepo, sitesRepo, crawlsQueue, redis);

  return {
    service,
    createQueuedRun,
    attachBullJobId,
    markFailed,
    transitionQueuedToCancelled,
    findRunById,
    findRunsBySiteId,
    findGraphByRunId,
    findSiteById,
    addJob,
    removeJob,
    publish,
  };
}

describe('CrawlsService', () => {
  it('throws NotFoundException when triggering a crawl for an unknown site', async () => {
    const { service, findSiteById } = makeDeps();
    findSiteById.mockResolvedValue(null);

    await expect(
      service.triggerCrawl('11111111-1111-4111-8111-111111111111'),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws 409 CRAWL_ALREADY_ACTIVE when site already has an active crawl', async () => {
    const site = makeSite();
    const { service, findSiteById, createQueuedRun } = makeDeps();
    findSiteById.mockResolvedValue(site);
    createQueuedRun.mockRejectedValue(new CrawlAlreadyActiveError(site.id));

    await expect(service.triggerCrawl(site.id)).rejects.toThrow(
      ConflictException,
    );
  });

  it('creates queued run, enqueues BullMQ job, and attaches bullJobId', async () => {
    const site = makeSite();
    const run = makeRun();
    const updated = makeRun({ bullJobId: `crawl-${run.id}` });
    const { service, findSiteById, createQueuedRun, addJob, attachBullJobId } =
      makeDeps();
    findSiteById.mockResolvedValue(site);
    createQueuedRun.mockResolvedValue(run);
    addJob.mockResolvedValue({ id: `crawl-${run.id}` });
    attachBullJobId.mockResolvedValue(updated);

    const response = await service.triggerCrawl(site.id);

    expect(addJob).toHaveBeenCalledWith(
      'crawl',
      { crawlRunId: run.id },
      { attempts: 1, jobId: `crawl-${run.id}` },
    );
    expect(attachBullJobId).toHaveBeenCalledWith(run.id, `crawl-${run.id}`);
    expect(response.bullJobId).toBe(`crawl-${run.id}`);
    expect(response.status).toBe('queued');
  });

  it('marks run failed if enqueuing to BullMQ throws', async () => {
    const site = makeSite();
    const run = makeRun();
    const { service, findSiteById, createQueuedRun, addJob, markFailed } =
      makeDeps();
    findSiteById.mockResolvedValue(site);
    createQueuedRun.mockResolvedValue(run);
    addJob.mockRejectedValue(new Error('Redis down'));

    await expect(service.triggerCrawl(site.id)).rejects.toThrow('Redis down');
    expect(markFailed).toHaveBeenCalledWith(
      run.id,
      'Failed to enqueue crawl: Redis down',
    );
  });

  it('cancels queued crawls immediately and publishes Redis cancel signal for running crawls', async () => {
    const queuedRun = makeRun({ status: 'queued', bullJobId: 'job-123' });
    const cancelledRun = makeRun({
      status: 'cancelled',
      bullJobId: 'job-123',
      finishedAt: new Date('2026-12-05T01:00:00.000Z'),
    });
    const deps1 = makeDeps();
    deps1.findRunById.mockResolvedValue(queuedRun);
    deps1.removeJob.mockResolvedValue(1);
    deps1.transitionQueuedToCancelled.mockResolvedValue(cancelledRun);

    const res1 = await deps1.service.cancelCrawl(queuedRun.id);
    expect(deps1.removeJob).toHaveBeenCalledWith('job-123');
    expect(res1.status).toBe('cancelled');

    const runningRun = makeRun({ status: 'running' });
    const deps2 = makeDeps();
    deps2.findRunById.mockResolvedValue(runningRun);

    const res2 = await deps2.service.cancelCrawl(runningRun.id);
    expect(deps2.publish).toHaveBeenCalledWith(
      crawlCancelChannel(runningRun.id),
      'cancel',
    );
    expect(res2.status).toBe('running');
  });

  it('throws 409 INVALID_STATE_TRANSITION when cancelling terminal crawl runs', async () => {
    const { service, findRunById } = makeDeps();
    findRunById.mockResolvedValue(makeRun({ status: 'completed' }));

    await expect(
      service.cancelCrawl('22222222-2222-4222-8222-222222222222'),
    ).rejects.toThrow(ConflictException);
  });

  it('returns pruned empty graph when graphPrunedAt is set and filtered graph otherwise', async () => {
    const prunedRun = makeRun({
      status: 'completed',
      graphPrunedAt: new Date('2026-12-06T00:00:00.000Z'),
    });
    const deps1 = makeDeps();
    deps1.findRunById.mockResolvedValue(prunedRun);

    const prunedGraph = await deps1.service.getGraph(prunedRun.id, {
      health: 'all',
      scope: 'all',
    });
    expect(prunedGraph).toEqual({
      crawlRunId: prunedRun.id,
      pruned: true,
      nodes: [],
      edges: [],
    });
    expect(deps1.findGraphByRunId).not.toHaveBeenCalled();

    const activeRun = makeRun({ status: 'completed', graphPrunedAt: null });
    const deps2 = makeDeps();
    deps2.findRunById.mockResolvedValue(activeRun);
    deps2.findGraphByRunId.mockResolvedValue({
      nodes: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          url: 'https://docs.example.com/missing',
          isInternal: true,
          depth: 1,
          statusCode: 404,
          healthStatus: 'broken',
          responseTimeMs: 12,
          errorReason: 'HTTP_404',
          title: null,
        },
      ],
      edges: [],
    });

    const filtered = await deps2.service.getGraph(activeRun.id, {
      health: 'broken',
      scope: 'internal',
    });
    expect(deps2.findGraphByRunId).toHaveBeenCalledWith(activeRun.id, {
      health: 'broken',
      scope: 'internal',
    });
    expect(filtered.pruned).toBe(false);
    expect(filtered.nodes).toHaveLength(1);
  });
});
