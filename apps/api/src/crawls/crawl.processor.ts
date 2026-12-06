import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, Optional } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { ChannelsRepository } from '../channels/channels.repository.js';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { BfsCrawler } from '../crawler/bfs-crawler.js';
import type { Fetcher } from '../crawler/fetcher.interface.js';
import { FetcherFactory } from '../crawler/fetcher-factory.js';
import type { AlertPayload } from '../notifications/adapters/notification-adapter.interface.js';
import {
  NOTIFICATIONS_QUEUE_NAME,
  type NotificationJobPayload,
} from '../notifications/notifications.constants.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import { SitesRepository, type SiteRecord } from '../sites/sites.repository.js';
import { CrawlEventsService } from './crawl-events.service.js';
import { CrawlRetentionService } from './crawl-retention.service.js';
import {
  CRAWLS_QUEUE_NAME,
  crawlCancelChannel,
  type CrawlJobPayload,
} from './crawls.constants.js';
import {
  CrawlAlreadyActiveError,
  CrawlsRepository,
} from './crawls.repository.js';
import { type CrawlRunRecord, toCrawlRunResponse } from './crawls.schemas.js';

/**
 * BullMQ worker processor that executes queued website crawls using BfsCrawler,
 * persists discovered nodes and edges, and honors Redis cancellation signals.
 */
@Processor(CRAWLS_QUEUE_NAME)
export class CrawlProcessor extends WorkerHost {
  private readonly logger = new Logger(CrawlProcessor.name);
  private readonly fetcherFactory: FetcherFactory;

  constructor(
    private readonly crawlsRepo: CrawlsRepository,
    private readonly sitesRepo: SitesRepository,
    @Inject(ENV_CONFIG) private readonly config: EnvConfig,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() fetcherFactory?: FetcherFactory,
    @Optional() private readonly retentionService?: CrawlRetentionService,
    @Optional() private readonly eventsService?: CrawlEventsService,
    @Optional() private readonly channelsRepo?: ChannelsRepository,
    @Optional()
    @InjectQueue(NOTIFICATIONS_QUEUE_NAME)
    private readonly notificationsQueue?: Queue<NotificationJobPayload>,
  ) {
    super();
    this.fetcherFactory =
      fetcherFactory ??
      new FetcherFactory({
        playwrightEnabled: this.config.PLAYWRIGHT_ENABLED,
        allowPrivateNetworks: this.config.ALLOW_PRIVATE_NETWORKS,
      });
  }

  private async resolveRunAndSite(
    job: Job<CrawlJobPayload>,
  ): Promise<{ run: CrawlRunRecord; site: SiteRecord } | null> {
    if ('crawlRunId' in job.data) {
      const run = await this.crawlsRepo.findById(job.data.crawlRunId);
      if (!run || run.status !== 'queued') {
        return null;
      }

      const site = await this.sitesRepo.findById(run.siteId);
      if (!site) {
        await this.crawlsRepo.markFailed(run.id, 'Site not found');
        return null;
      }

      return { run, site };
    }

    const site = await this.sitesRepo.findById(job.data.siteId);
    if (!site || !site.isActive || !site.cronExpression) {
      return null;
    }

    let run: CrawlRunRecord;
    try {
      run = await this.crawlsRepo.createQueuedRun(site.id, 'scheduled');
    } catch (error) {
      if (error instanceof CrawlAlreadyActiveError) {
        this.logger.log(
          `Skipping scheduled crawl for site ${site.id}: active crawl already exists`,
        );
        return null;
      }
      throw error;
    }

    if (job.id) {
      await this.crawlsRepo.attachBullJobId(run.id, String(job.id));
    }

    return { run, site };
  }

  async process(job: Job<CrawlJobPayload>): Promise<void> {
    const resolved = await this.resolveRunAndSite(job);
    if (!resolved) {
      return;
    }
    const { run, site } = resolved;

    const started = await this.crawlsRepo.markRunning(run.id);
    if (!started) {
      return;
    }

    const abortController = new AbortController();
    const cancelChannel = crawlCancelChannel(run.id);
    const subscriber = this.redis.duplicate({ lazyConnect: true });
    subscriber.on('error', (error: unknown) => {
      this.logger.warn(
        `Cancel subscriber error for crawl ${run.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });

    let fetcher: Fetcher | null = null;
    const nodeIdByUrl = new Map<string, string>();
    const liveCounts = {
      totalUrls: 0,
      healthyCount: 0,
      warningCount: 0,
      brokenCount: 0,
    };

    try {
      await subscriber.connect();
      subscriber.on('message', (channel: string) => {
        if (channel === cancelChannel) {
          abortController.abort();
        }
      });
      await subscriber.subscribe(cancelChannel);

      fetcher = this.fetcherFactory.create(site.fetcherType);
      const crawler = new BfsCrawler({ fetcher });

      const summary = await crawler.crawl(
        {
          startUrl: site.startUrl,
          maxDepth: site.maxDepth,
          maxPages: site.maxPages,
          concurrency: site.concurrency,
          requestTimeoutMs: site.requestTimeoutMs,
          respectRobotsTxt: site.respectRobotsTxt,
          allowPrivateNetworks: this.config.ALLOW_PRIVATE_NETWORKS,
        },
        {
          signal: abortController.signal,
          callbacks: {
            onNodeChecked: async (node) => {
              const nodeId = await this.crawlsRepo.upsertNode(run.id, {
                url: node.url,
                isInternal: node.isInternal,
                depth: node.depth,
                statusCode: node.statusCode,
                healthStatus: node.healthStatus,
                responseTimeMs: node.responseTimeMs,
                errorReason: node.errorReason,
                title: node.title,
              });
              nodeIdByUrl.set(node.url, nodeId);

              liveCounts.totalUrls += 1;
              if (node.healthStatus === 'healthy') {
                liveCounts.healthyCount += 1;
              } else if (node.healthStatus === 'warning') {
                liveCounts.warningCount += 1;
              } else {
                liveCounts.brokenCount += 1;
              }

              await this.eventsService
                ?.publish(run.id, {
                  type: 'node:checked',
                  data: {
                    node: {
                      id: nodeId,
                      url: node.url,
                      isInternal: node.isInternal,
                      depth: node.depth,
                      statusCode: node.statusCode,
                      healthStatus: node.healthStatus,
                      responseTimeMs: node.responseTimeMs,
                      errorReason: node.errorReason,
                      title: node.title,
                    },
                    counts: { ...liveCounts },
                  },
                })
                .catch(() => undefined);
            },
            onEdgeDiscovered: async (edge) => {
              const sourceNodeId = nodeIdByUrl.get(edge.sourceUrl);
              const targetNodeId = nodeIdByUrl.get(edge.targetUrl);
              if (sourceNodeId && targetNodeId) {
                const edgeId = await this.crawlsRepo.upsertEdge(
                  run.id,
                  sourceNodeId,
                  targetNodeId,
                  edge.anchorText,
                );
                await this.eventsService
                  ?.publish(run.id, {
                    type: 'edge:discovered',
                    data: {
                      edge: {
                        id: edgeId,
                        source: sourceNodeId,
                        target: targetNodeId,
                        anchorText: edge.anchorText,
                      },
                    },
                  })
                  .catch(() => undefined);
              }
            },
          },
        },
      );

      const counts = {
        totalUrls: summary.totalUrls,
        healthyCount: summary.healthyCount,
        warningCount: summary.warningCount,
        brokenCount: summary.brokenCount,
      };

      if (summary.status === 'cancelled' || abortController.signal.aborted) {
        const cancelled = await this.crawlsRepo.markCancelled(run.id, counts);
        if (cancelled) {
          await this.eventsService
            ?.publish(run.id, {
              type: 'run:finished',
              data: { run: toCrawlRunResponse(cancelled) },
            })
            .catch(() => undefined);
        }
      } else {
        const completed = await this.crawlsRepo.markCompleted(run.id, counts);
        if (this.retentionService) {
          try {
            await this.retentionService.pruneSiteRuns(
              site.id,
              site.retentionCount,
            );
          } catch (retentionError) {
            this.logger.warn(
              `Retention pruning failed for site ${site.id}: ${
                retentionError instanceof Error
                  ? retentionError.message
                  : String(retentionError)
              }`,
            );
          }
        }
        if (completed) {
          await this.eventsService
            ?.publish(run.id, {
              type: 'run:finished',
              data: { run: toCrawlRunResponse(completed) },
            })
            .catch(() => undefined);

          if (counts.brokenCount >= 1) {
            await this.enqueueBrokenLinkAlerts(completed, site);
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Crawl ${run.id} failed: ${message}`);
      const failed = await this.crawlsRepo.markFailed(run.id, message);
      if (failed) {
        await this.eventsService
          ?.publish(run.id, {
            type: 'run:finished',
            data: { run: toCrawlRunResponse(failed) },
          })
          .catch(() => undefined);
      }
    } finally {
      await fetcher?.close?.().catch(() => undefined);
      await subscriber.unsubscribe(cancelChannel).catch(() => undefined);
      await subscriber.quit().catch(() => {
        subscriber.disconnect();
      });
    }
  }

  private async enqueueBrokenLinkAlerts(
    run: CrawlRunRecord,
    site: SiteRecord,
  ): Promise<void> {
    if (!this.channelsRepo || !this.notificationsQueue) {
      return;
    }

    try {
      const enabledChannels = await this.channelsRepo.findEnabledBySiteId(
        site.id,
      );
      if (enabledChannels.length === 0) {
        return;
      }

      const topBrokenLinks = await this.crawlsRepo.findTopBrokenLinksByRunId(
        run.id,
        10,
      );
      const baseOrigin = (
        this.config.CORS_ORIGIN ?? 'http://localhost:5173'
      ).replace(/\/$/, '');
      const payload: AlertPayload = {
        siteName: site.name,
        siteUrl: site.startUrl,
        crawlRunId: run.id,
        finishedAt: (run.finishedAt ?? new Date()).toISOString(),
        totalUrls: run.totalUrls,
        healthyCount: run.healthyCount,
        warningCount: run.warningCount,
        brokenCount: run.brokenCount,
        topBrokenLinks,
        dashboardUrl: `${baseOrigin}/crawls/${run.id}`,
      };

      await Promise.all(
        enabledChannels.map((channel) =>
          this.notificationsQueue!.add(
            'deliver-alert',
            { channelId: channel.id, payload },
            {
              attempts: 3,
              backoff: { type: 'exponential', delay: 5000 },
            },
          ),
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Failed to enqueue broken-link alerts for crawl ${run.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
