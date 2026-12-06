import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  Inject,
  Injectable,
  type MessageEvent,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Observable } from 'rxjs';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import { SitesRepository } from '../sites/sites.repository.js';
import { CrawlEventsService } from './crawl-events.service.js';
import {
  CRAWLS_QUEUE_NAME,
  crawlCancelChannel,
  type CrawlJobPayload,
} from './crawls.constants.js';
import {
  CrawlAlreadyActiveError,
  CrawlsRepository,
} from './crawls.repository.js';
import {
  type CrawlGraphQuery,
  type CrawlGraphResponse,
  type CrawlListQuery,
  type CrawlRunListResponse,
  type CrawlRunRecord,
  type CrawlRunResponse,
  toCrawlRunResponse,
} from './crawls.schemas.js';

@Injectable()
export class CrawlsService {
  constructor(
    private readonly crawlsRepo: CrawlsRepository,
    private readonly sitesRepo: SitesRepository,
    @InjectQueue(CRAWLS_QUEUE_NAME)
    private readonly crawlsQueue: Queue<CrawlJobPayload>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() private readonly eventsService?: CrawlEventsService,
  ) {}

  async triggerCrawl(siteId: string): Promise<CrawlRunResponse> {
    const site = await this.sitesRepo.findById(siteId);
    if (!site) {
      throw new NotFoundException(`Site ${siteId} not found`);
    }

    let run: CrawlRunRecord;
    try {
      run = await this.crawlsRepo.createQueuedRun(siteId, 'manual');
    } catch (error) {
      if (error instanceof CrawlAlreadyActiveError) {
        throw new ConflictException({
          code: 'CRAWL_ALREADY_ACTIVE',
          message: `Site ${siteId} already has an active crawl`,
        });
      }
      throw error;
    }

    try {
      const job = await this.crawlsQueue.add(
        'crawl',
        { crawlRunId: run.id },
        { attempts: 1, jobId: `crawl-${run.id}` },
      );
      if (job.id) {
        const updated = await this.crawlsRepo.attachBullJobId(
          run.id,
          String(job.id),
        );
        if (updated) {
          return toCrawlRunResponse(updated);
        }
      }
      return toCrawlRunResponse(run);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.crawlsRepo.markFailed(
        run.id,
        `Failed to enqueue crawl: ${message}`,
      );
      throw error;
    }
  }

  async findBySiteId(
    siteId: string,
    query: CrawlListQuery,
  ): Promise<CrawlRunListResponse> {
    const site = await this.sitesRepo.findById(siteId);
    if (!site) {
      throw new NotFoundException(`Site ${siteId} not found`);
    }

    const page = await this.crawlsRepo.findBySiteId(siteId, {
      limit: query.limit,
      cursor: query.cursor,
    });

    return {
      items: page.items.map(toCrawlRunResponse),
      nextCursor: page.nextCursor,
    };
  }

  async findById(runId: string): Promise<CrawlRunResponse> {
    const run = await this.crawlsRepo.findById(runId);
    if (!run) {
      throw new NotFoundException(`Crawl run ${runId} not found`);
    }
    return toCrawlRunResponse(run);
  }

  async getGraph(
    runId: string,
    query: CrawlGraphQuery,
  ): Promise<CrawlGraphResponse> {
    const run = await this.crawlsRepo.findById(runId);
    if (!run) {
      throw new NotFoundException(`Crawl run ${runId} not found`);
    }

    if (run.graphPrunedAt !== null) {
      return {
        crawlRunId: run.id,
        pruned: true,
        nodes: [],
        edges: [],
      };
    }

    const graph = await this.crawlsRepo.findGraphByRunId(run.id, query);
    return {
      crawlRunId: run.id,
      pruned: false,
      nodes: graph.nodes,
      edges: graph.edges,
    };
  }

  async cancelCrawl(runId: string): Promise<CrawlRunResponse> {
    const run = await this.crawlsRepo.findById(runId);
    if (!run) {
      throw new NotFoundException(`Crawl run ${runId} not found`);
    }

    if (run.status === 'queued') {
      if (run.bullJobId) {
        await this.crawlsQueue.remove(run.bullJobId).catch(() => undefined);
      }
      const cancelled = await this.crawlsRepo.transitionQueuedToCancelled(
        run.id,
      );
      if (cancelled) {
        const response = toCrawlRunResponse(cancelled);
        await this.eventsService
          ?.publish(cancelled.id, {
            type: 'run:finished',
            data: { run: response },
          })
          .catch(() => undefined);
        return response;
      }
      const current = await this.crawlsRepo.findById(run.id);
      if (!current) {
        throw new NotFoundException(`Crawl run ${runId} not found`);
      }
      return this.handleRunningOrTerminalCancel(current);
    }

    return this.handleRunningOrTerminalCancel(run);
  }

  private async handleRunningOrTerminalCancel(
    run: CrawlRunRecord,
  ): Promise<CrawlRunResponse> {
    if (run.status !== 'running') {
      throw new ConflictException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Cannot cancel crawl in status "${run.status}"`,
      });
    }

    if (this.redis.status === 'wait') {
      await this.redis.connect();
    }
    await this.redis.publish(crawlCancelChannel(run.id), 'cancel');
    return toCrawlRunResponse(run);
  }

  async streamCrawl(runId: string): Promise<Observable<MessageEvent>> {
    const initialRun = await this.crawlsRepo.findById(runId);
    if (!initialRun) {
      throw new NotFoundException(`Crawl run ${runId} not found`);
    }

    if (!this.eventsService) {
      throw new Error('CrawlEventsService is not available');
    }

    return this.eventsService.subscribe(runId, async () => {
      const latestRun = await this.crawlsRepo.findById(runId);
      const effectiveRun = latestRun ?? initialRun;
      if (effectiveRun.graphPrunedAt !== null) {
        return {
          run: toCrawlRunResponse(effectiveRun),
          nodes: [],
          edges: [],
        };
      }
      const graph = await this.crawlsRepo.findGraphByRunId(runId, {
        health: 'all',
        scope: 'all',
      });
      return {
        run: toCrawlRunResponse(effectiveRun),
        nodes: graph.nodes,
        edges: graph.edges,
      };
    });
  }
}
