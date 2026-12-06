import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import type { HealthStatus } from '../crawler/crawler.types.js';
import type { LinkGuardDb } from '../db/index.js';
import { crawlEdges, crawlNodes, crawlRuns } from '../db/schema.js';
import type { CrawlRunRecord, CrawlTrigger } from './crawls.schemas.js';

export interface CrawlCounts {
  totalUrls: number;
  healthyCount: number;
  warningCount: number;
  brokenCount: number;
}

export interface UpsertCrawlNodeInput {
  url: string;
  isInternal: boolean;
  depth: number;
  statusCode: number | null;
  healthStatus: HealthStatus;
  responseTimeMs: number;
  errorReason: string | null;
  title: string | null;
}

export class CrawlAlreadyActiveError extends Error {
  constructor(public readonly siteId: string) {
    super(`Site ${siteId} already has an active crawl`);
    this.name = 'CrawlAlreadyActiveError';
  }
}

function isPgUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 4 && typeof current === 'object' && current !== null;
    depth++
  ) {
    const code = (current as { code?: unknown }).code;
    if (code === '23505') {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

@Injectable()
export class CrawlsRepository {
  constructor(@InjectDrizzle() private readonly db: LinkGuardDb) {}

  async createQueuedRun(
    siteId: string,
    trigger: CrawlTrigger,
  ): Promise<CrawlRunRecord> {
    try {
      const [run] = await this.db
        .insert(crawlRuns)
        .values({ siteId, trigger, status: 'queued' })
        .returning();
      if (!run) {
        throw new Error('Failed to insert crawl run');
      }
      return run;
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new CrawlAlreadyActiveError(siteId);
      }
      throw error;
    }
  }

  async attachBullJobId(
    runId: string,
    bullJobId: string,
  ): Promise<CrawlRunRecord | null> {
    const [run] = await this.db
      .update(crawlRuns)
      .set({ bullJobId })
      .where(eq(crawlRuns.id, runId))
      .returning();
    return run ?? null;
  }

  async markRunning(runId: string): Promise<CrawlRunRecord | null> {
    const [run] = await this.db
      .update(crawlRuns)
      .set({ status: 'running', startedAt: new Date() })
      .where(and(eq(crawlRuns.id, runId), eq(crawlRuns.status, 'queued')))
      .returning();
    return run ?? null;
  }

  async markCompleted(
    runId: string,
    counts: CrawlCounts,
  ): Promise<CrawlRunRecord | null> {
    const [run] = await this.db
      .update(crawlRuns)
      .set({
        status: 'completed',
        ...counts,
        finishedAt: new Date(),
      })
      .where(eq(crawlRuns.id, runId))
      .returning();
    return run ?? null;
  }

  async markCancelled(
    runId: string,
    counts: CrawlCounts,
  ): Promise<CrawlRunRecord | null> {
    const [run] = await this.db
      .update(crawlRuns)
      .set({
        status: 'cancelled',
        ...counts,
        finishedAt: new Date(),
      })
      .where(eq(crawlRuns.id, runId))
      .returning();
    return run ?? null;
  }

  async markFailed(
    runId: string,
    errorMessage: string,
    counts?: Partial<CrawlCounts>,
  ): Promise<CrawlRunRecord | null> {
    const [run] = await this.db
      .update(crawlRuns)
      .set({
        status: 'failed',
        errorMessage,
        ...counts,
        finishedAt: new Date(),
      })
      .where(eq(crawlRuns.id, runId))
      .returning();
    return run ?? null;
  }

  async transitionQueuedToCancelled(
    runId: string,
  ): Promise<CrawlRunRecord | null> {
    const [run] = await this.db
      .update(crawlRuns)
      .set({ status: 'cancelled', finishedAt: new Date() })
      .where(and(eq(crawlRuns.id, runId), eq(crawlRuns.status, 'queued')))
      .returning();
    return run ?? null;
  }

  async findById(runId: string): Promise<CrawlRunRecord | null> {
    const [run] = await this.db
      .select()
      .from(crawlRuns)
      .where(eq(crawlRuns.id, runId))
      .limit(1);
    return run ?? null;
  }

  async findBySiteId(
    siteId: string,
    options: { limit: number; cursor?: string },
  ): Promise<{ items: CrawlRunRecord[]; nextCursor: string | null }> {
    let whereClause = eq(crawlRuns.siteId, siteId);

    if (options.cursor) {
      const [cursorRow] = await this.db
        .select({ id: crawlRuns.id, createdAt: crawlRuns.createdAt })
        .from(crawlRuns)
        .where(
          and(eq(crawlRuns.id, options.cursor), eq(crawlRuns.siteId, siteId)),
        )
        .limit(1);

      if (!cursorRow) {
        return { items: [], nextCursor: null };
      }

      const keysetFilter = or(
        lt(crawlRuns.createdAt, cursorRow.createdAt),
        and(
          eq(crawlRuns.createdAt, cursorRow.createdAt),
          lt(crawlRuns.id, cursorRow.id),
        ),
      );
      whereClause = and(whereClause, keysetFilter)!;
    }

    const rows = await this.db
      .select()
      .from(crawlRuns)
      .where(whereClause)
      .orderBy(desc(crawlRuns.createdAt), desc(crawlRuns.id))
      .limit(options.limit + 1);

    const hasMore = rows.length > options.limit;
    const items = hasMore ? rows.slice(0, options.limit) : rows;
    const lastItem = items[items.length - 1];
    const nextCursor = hasMore && lastItem ? lastItem.id : null;

    return { items, nextCursor };
  }

  async findLatestBySiteIds(
    siteIds: string[],
  ): Promise<Map<string, CrawlRunRecord>> {
    if (siteIds.length === 0) {
      return new Map();
    }

    const rows = await this.db
      .selectDistinctOn([crawlRuns.siteId])
      .from(crawlRuns)
      .where(inArray(crawlRuns.siteId, siteIds))
      .orderBy(crawlRuns.siteId, desc(crawlRuns.createdAt), desc(crawlRuns.id));

    const map = new Map<string, CrawlRunRecord>();
    for (const row of rows) {
      map.set(row.siteId, row);
    }
    return map;
  }

  async upsertNode(
    crawlRunId: string,
    node: UpsertCrawlNodeInput,
  ): Promise<string> {
    const [row] = await this.db
      .insert(crawlNodes)
      .values({
        crawlRunId,
        ...node,
      })
      .onConflictDoUpdate({
        target: [crawlNodes.crawlRunId, crawlNodes.url],
        set: {
          isInternal: node.isInternal,
          depth: node.depth,
          statusCode: node.statusCode,
          healthStatus: node.healthStatus,
          responseTimeMs: node.responseTimeMs,
          errorReason: node.errorReason,
          title: node.title,
          checkedAt: new Date(),
        },
      })
      .returning({ id: crawlNodes.id });

    if (!row) {
      throw new Error('Failed to upsert crawl node');
    }
    return row.id;
  }

  async upsertEdge(
    crawlRunId: string,
    sourceNodeId: string,
    targetNodeId: string,
    anchorText: string | null,
  ): Promise<string> {
    const [row] = await this.db
      .insert(crawlEdges)
      .values({
        crawlRunId,
        sourceNodeId,
        targetNodeId,
        anchorText,
      })
      .onConflictDoUpdate({
        target: [
          crawlEdges.crawlRunId,
          crawlEdges.sourceNodeId,
          crawlEdges.targetNodeId,
        ],
        set: {
          anchorText,
        },
      })
      .returning({ id: crawlEdges.id });

    if (!row) {
      throw new Error('Failed to upsert crawl edge');
    }
    return row.id;
  }

  async pruneExcessRunGraphs(
    siteId: string,
    retentionCount: number,
  ): Promise<number> {
    return this.db.transaction(async (tx) => {
      const completedRuns = await tx
        .select({
          id: crawlRuns.id,
          graphPrunedAt: crawlRuns.graphPrunedAt,
        })
        .from(crawlRuns)
        .where(
          and(eq(crawlRuns.siteId, siteId), eq(crawlRuns.status, 'completed')),
        )
        .orderBy(
          desc(crawlRuns.finishedAt),
          desc(crawlRuns.createdAt),
          desc(crawlRuns.id),
        );

      const runsToPrune = completedRuns
        .slice(retentionCount)
        .filter((run) => run.graphPrunedAt === null)
        .map((run) => run.id);

      if (runsToPrune.length === 0) {
        return 0;
      }

      await tx
        .delete(crawlEdges)
        .where(inArray(crawlEdges.crawlRunId, runsToPrune));
      await tx
        .delete(crawlNodes)
        .where(inArray(crawlNodes.crawlRunId, runsToPrune));
      await tx
        .update(crawlRuns)
        .set({ graphPrunedAt: new Date() })
        .where(inArray(crawlRuns.id, runsToPrune));

      return runsToPrune.length;
    });
  }
}
