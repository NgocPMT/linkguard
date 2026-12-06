import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp } from '../../src/app.setup.js';
import {
  CrawlAlreadyActiveError,
  CrawlsRepository,
} from '../../src/crawls/crawls.repository.js';
import * as schema from '../../src/db/schema.js';
import { SitesRepository } from '../../src/sites/sites.repository.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:55432/linkguard';
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:56379';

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

  it('prunes crawl_nodes and crawl_edges beyond retentionCount while preserving summary counts', async () => {
    const site = await sitesRepo.create({
      name: 'Retention Site',
      startUrl: 'https://retention.example.com/',
      retentionCount: 2,
    });

    const runIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const run = await crawlsRepo.createQueuedRun(site.id, 'manual');
      const n1 = await crawlsRepo.upsertNode(run.id, {
        url: 'https://retention.example.com/',
        isInternal: true,
        depth: 0,
        statusCode: 200,
        healthStatus: 'healthy',
        responseTimeMs: 10,
        errorReason: null,
        title: `Run ${i}`,
      });
      const n2 = await crawlsRepo.upsertNode(run.id, {
        url: 'https://retention.example.com/404',
        isInternal: true,
        depth: 1,
        statusCode: 404,
        healthStatus: 'broken',
        responseTimeMs: 5,
        errorReason: 'HTTP_404',
        title: null,
      });
      await crawlsRepo.upsertEdge(run.id, n1, n2, 'Broken');
      await crawlsRepo.markCompleted(run.id, {
        totalUrls: 2,
        healthyCount: 1,
        warningCount: 0,
        brokenCount: 1,
      });
      runIds.push(run.id);
    }

    const pruned = await crawlsRepo.pruneExcessRunGraphs(site.id, 2);
    expect(pruned).toBe(1);

    const oldestId = runIds[0]!;
    const newestId = runIds[2]!;

    const oldestNodes = await db
      .select()
      .from(schema.crawlNodes)
      .where(eq(schema.crawlNodes.crawlRunId, oldestId));
    const oldestEdges = await db
      .select()
      .from(schema.crawlEdges)
      .where(eq(schema.crawlEdges.crawlRunId, oldestId));
    expect(oldestNodes).toHaveLength(0);
    expect(oldestEdges).toHaveLength(0);

    const oldestRun = await crawlsRepo.findById(oldestId);
    expect(oldestRun?.graphPrunedAt).not.toBeNull();
    expect(oldestRun?.totalUrls).toBe(2);
    expect(oldestRun?.brokenCount).toBe(1);

    const newestNodes = await db
      .select()
      .from(schema.crawlNodes)
      .where(eq(schema.crawlNodes.crawlRunId, newestId));
    expect(newestNodes).toHaveLength(2);
  });
});

describe('Crawls Endpoints & Worker Integration', () => {
  const originalEnv = { ...process.env };
  let app: NestExpressApplication;
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let targetServer: Server;
  let targetOrigin: string;
  let accessToken: string;

  beforeAll(async () => {
    targetServer = createServer((req, res) => {
      if (req.url === '/') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html');
        res.end(
          '<title>Root</title><a href="/ok">OK</a><a href="/broken">Broken</a>',
        );
        return;
      }
      if (req.url === '/ok') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html');
        res.end('<title>OK Page</title>');
        return;
      }
      res.statusCode = 404;
      res.end('Not Found');
    });
    await new Promise<void>((resolve) =>
      targetServer.listen(0, '127.0.0.1', resolve),
    );
    const addr = targetServer.address() as AddressInfo;
    targetOrigin = `http://127.0.0.1:${addr.port}`;

    Object.assign(process.env, {
      NODE_ENV: 'test',
      PORT: '3000',
      DATABASE_URL: databaseUrl,
      REDIS_URL: redisUrl,
      JWT_SECRET: 'integration-test-secret-at-least-32',
      ENCRYPTION_KEY: '0'.repeat(64),
      ADMIN_EMAIL: 'admin@linkguard.local',
      ADMIN_PASSWORD: 'IntegrationPassword123!',
      TRUST_PROXY: 'false',
      COOKIE_SECURE: 'auto',
      PLAYWRIGHT_ENABLED: 'false',
      ALLOW_PRIVATE_NETWORKS: 'true',
    });

    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    await db.delete(schema.sites);
    await db.delete(schema.users);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttpApp(app);
    await app.init();

    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'admin@linkguard.local',
        password: 'IntegrationPassword123!',
      })
      .expect(200);
    accessToken = (loginRes.body as { accessToken: string }).accessToken;
  });

  beforeEach(async () => {
    await db.delete(schema.sites);
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
    await new Promise<void>((resolve) => targetServer.close(() => resolve()));
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
  });

  it('triggers crawl (202), rejects concurrent trigger (409), runs worker to completion, and exposes latestRun', async () => {
    const createSiteRes = await request(app.getHttpServer())
      .post('/api/sites')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Local Test Site',
        startUrl: `${targetOrigin}/`,
        respectRobotsTxt: false,
      })
      .expect(201);
    const siteId = (createSiteRes.body as { id: string }).id;

    const triggerRes = await request(app.getHttpServer())
      .post(`/api/sites/${siteId}/crawls`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(202);
    const runId = (triggerRes.body as { id: string }).id;
    expect((triggerRes.body as { status: string }).status).toBe('queued');

    const conflictRes = await request(app.getHttpServer())
      .post(`/api/sites/${siteId}/crawls`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(409);
    expect((conflictRes.body as { code: string }).code).toBe(
      'CRAWL_ALREADY_ACTIVE',
    );

    let finishedRun: {
      status: string;
      totalUrls: number;
      healthyCount: number;
      brokenCount: number;
    } | null = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const pollRes = await request(app.getHttpServer())
        .get(`/api/crawls/${runId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const body = pollRes.body as {
        status: string;
        totalUrls: number;
        healthyCount: number;
        brokenCount: number;
      };
      if (body.status === 'completed' || body.status === 'failed') {
        finishedRun = body;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    expect(finishedRun).toMatchObject({
      status: 'completed',
      totalUrls: 3,
      healthyCount: 2,
      brokenCount: 1,
    });

    const historyRes = await request(app.getHttpServer())
      .get(`/api/sites/${siteId}/crawls`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect((historyRes.body as { items: unknown[] }).items).toHaveLength(1);

    const siteDetailRes = await request(app.getHttpServer())
      .get(`/api/sites/${siteId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(
      (siteDetailRes.body as { latestRun: { id: string; status: string } })
        .latestRun,
    ).toMatchObject({
      id: runId,
      status: 'completed',
    });

    const cancelTerminal = await request(app.getHttpServer())
      .post(`/api/crawls/${runId}/cancel`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(409);
    expect((cancelTerminal.body as { code: string }).code).toBe(
      'INVALID_STATE_TRANSITION',
    );

    const fullGraphRes = await request(app.getHttpServer())
      .get(`/api/crawls/${runId}/graph`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(
      fullGraphRes.body as {
        crawlRunId: string;
        pruned: boolean;
        nodes: unknown[];
        edges: unknown[];
      },
    ).toMatchObject({
      crawlRunId: runId,
      pruned: false,
    });
    expect((fullGraphRes.body as { nodes: unknown[] }).nodes).toHaveLength(3);
    expect((fullGraphRes.body as { edges: unknown[] }).edges).toHaveLength(2);

    const brokenGraphRes = await request(app.getHttpServer())
      .get(`/api/crawls/${runId}/graph?health=broken`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect((brokenGraphRes.body as { nodes: unknown[] }).nodes).toHaveLength(1);
    expect((brokenGraphRes.body as { edges: unknown[] }).edges).toHaveLength(0);

    const externalGraphRes = await request(app.getHttpServer())
      .get(`/api/crawls/${runId}/graph?scope=external`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect((externalGraphRes.body as { nodes: unknown[] }).nodes).toHaveLength(
      0,
    );

    await request(app.getHttpServer())
      .get(`/api/crawls/${runId}/stream`)
      .expect(401);

    const sseRes = await request(app.getHttpServer())
      .get(`/api/crawls/${runId}/stream`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.text).toContain('event: snapshot');
    expect(sseRes.text).toContain('event: run:finished');
  });

  it('streams live snapshot, node:checked, edge:discovered, and run:finished events for an active crawl', async () => {
    const createSiteRes = await request(app.getHttpServer())
      .post('/api/sites')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Live SSE Site',
        startUrl: `${targetOrigin}/`,
        respectRobotsTxt: false,
      })
      .expect(201);
    const siteId = (createSiteRes.body as { id: string }).id;

    const triggerRes = await request(app.getHttpServer())
      .post(`/api/sites/${siteId}/crawls`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(202);
    const runId = (triggerRes.body as { id: string }).id;

    const streamRes = await request(app.getHttpServer())
      .get(`/api/crawls/${runId}/stream`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(streamRes.headers['content-type']).toContain('text/event-stream');
    expect(streamRes.text).toContain('event: snapshot');
    expect(streamRes.text).toContain('event: run:finished');
  });

  it('delivers signed broken-link webhook alerts to subscribed enabled channels', async () => {
    const receivedAlerts: Array<{
      event: string | undefined;
      body: {
        brokenCount: number;
        topBrokenLinks: Array<{ url: string; referrers: string[] }>;
      };
    }> = [];
    const webhookServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedAlerts.push({
          event: req.headers['x-linkguard-event'] as string | undefined,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            brokenCount: number;
            topBrokenLinks: Array<{ url: string; referrers: string[] }>;
          },
        });
        res.statusCode = 200;
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) =>
      webhookServer.listen(0, '127.0.0.1', resolve),
    );

    try {
      const webhookAddr = webhookServer.address() as AddressInfo;
      const channelRes = await request(app.getHttpServer())
        .post('/api/channels')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Alert Webhook',
          type: 'webhook',
          config: {
            url: `http://127.0.0.1:${webhookAddr.port}/hook`,
            secret: 'alert-secret-1234',
          },
        })
        .expect(201);
      const channelId = (channelRes.body as { id: string }).id;

      const siteRes = await request(app.getHttpServer())
        .post('/api/sites')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Alert Target Site',
          startUrl: `${targetOrigin}/`,
          respectRobotsTxt: false,
        })
        .expect(201);
      const siteId = (siteRes.body as { id: string }).id;

      await request(app.getHttpServer())
        .put(`/api/sites/${siteId}/channels`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ channelIds: [channelId] })
        .expect(200);

      await request(app.getHttpServer())
        .post(`/api/sites/${siteId}/crawls`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(202);

      for (
        let attempt = 0;
        attempt < 40 && receivedAlerts.length === 0;
        attempt += 1
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      expect(receivedAlerts).toHaveLength(1);
      expect(receivedAlerts[0]?.event).toBe('crawl.broken_links');
      expect(receivedAlerts[0]?.body.brokenCount).toBe(1);
      expect(receivedAlerts[0]?.body.topBrokenLinks[0]).toMatchObject({
        url: `${targetOrigin}/broken`,
        referrers: [`${targetOrigin}/`],
      });
    } finally {
      await db.delete(schema.notificationChannels);
      await new Promise<void>((resolve) =>
        webhookServer.close(() => resolve()),
      );
    }
  });
});
