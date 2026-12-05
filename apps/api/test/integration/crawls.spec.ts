import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CrawlAlreadyActiveError,
  CrawlsRepository,
} from '../../src/crawls/crawls.repository.js';
import * as schema from '../../src/db/schema.js';
import { SitesRepository } from '../../src/sites/sites.repository.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:55432/linkguard';

describe('CrawlsRepository Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let sitesRepo: SitesRepository;
  let crawlsRepo: CrawlsRepository;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    sitesRepo = new SitesRepository(db);
    crawlsRepo = new CrawlsRepository(db);
  });

  beforeEach(async () => {
    await db.delete(schema.sites);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('enforces single active (queued or running) crawl per site via partial unique index', async () => {
    const site = await sitesRepo.create({
      name: 'Docs',
      startUrl: 'https://docs.example.com/',
    });

    const queued = await crawlsRepo.createQueuedRun(site.id, 'manual');
    expect(queued.status).toBe('queued');

    await expect(
      crawlsRepo.createQueuedRun(site.id, 'scheduled'),
    ).rejects.toThrow(CrawlAlreadyActiveError);

    const running = await crawlsRepo.markRunning(queued.id);
    expect(running?.status).toBe('running');

    await expect(crawlsRepo.createQueuedRun(site.id, 'manual')).rejects.toThrow(
      CrawlAlreadyActiveError,
    );

    await crawlsRepo.markCompleted(queued.id, {
      totalUrls: 4,
      healthyCount: 3,
      warningCount: 1,
      brokenCount: 0,
    });

    const nextRun = await crawlsRepo.createQueuedRun(site.id, 'manual');
    expect(nextRun.status).toBe('queued');
    expect(nextRun.id).not.toBe(queued.id);
  });

  it('paginates crawl runs in reverse chronological order using keyset UUID cursors', async () => {
    const site = await sitesRepo.create({
      name: 'Blog',
      startUrl: 'https://blog.example.com/',
    });

    const createdIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const run = await crawlsRepo.createQueuedRun(site.id, 'manual');
      await crawlsRepo.markCompleted(run.id, {
        totalUrls: i + 1,
        healthyCount: i + 1,
        warningCount: 0,
        brokenCount: 0,
      });
      createdIds.push(run.id);
    }

    const page1 = await crawlsRepo.findBySiteId(site.id, { limit: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBe(page1.items[1]!.id);

    const page2 = await crawlsRepo.findBySiteId(site.id, {
      limit: 2,
      cursor: page1.nextCursor!,
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();

    const combined = [...page1.items, ...page2.items].map((r) => r.id);
    expect(new Set(combined)).toEqual(new Set(createdIds));
  });

  it('upserts crawl_nodes and crawl_edges idempotently and finds latest runs per site', async () => {
    const site = await sitesRepo.create({
      name: 'App',
      startUrl: 'https://app.example.com/',
    });
    const run = await crawlsRepo.createQueuedRun(site.id, 'manual');

    const rootId = await crawlsRepo.upsertNode(run.id, {
      url: 'https://app.example.com/',
      isInternal: true,
      depth: 0,
      statusCode: 200,
      healthStatus: 'healthy',
      responseTimeMs: 12,
      errorReason: null,
      title: 'Home',
    });
    const sameRootId = await crawlsRepo.upsertNode(run.id, {
      url: 'https://app.example.com/',
      isInternal: true,
      depth: 0,
      statusCode: 200,
      healthStatus: 'healthy',
      responseTimeMs: 15,
      errorReason: null,
      title: 'Home Updated',
    });
    expect(sameRootId).toBe(rootId);

    const targetId = await crawlsRepo.upsertNode(run.id, {
      url: 'https://app.example.com/missing',
      isInternal: true,
      depth: 1,
      statusCode: 404,
      healthStatus: 'broken',
      responseTimeMs: 8,
      errorReason: 'HTTP_404',
      title: null,
    });

    const edgeId = await crawlsRepo.upsertEdge(
      run.id,
      rootId,
      targetId,
      'Broken Link',
    );
    const sameEdgeId = await crawlsRepo.upsertEdge(
      run.id,
      rootId,
      targetId,
      'Broken Link',
    );
    expect(sameEdgeId).toBe(edgeId);

    const latestMap = await crawlsRepo.findLatestBySiteIds([site.id]);
    expect(latestMap.get(site.id)?.id).toBe(run.id);
  });
});
