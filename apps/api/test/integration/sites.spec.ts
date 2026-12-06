import { getQueueToken } from '@nestjs/bullmq';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp } from '../../src/app.setup.js';
import { CRAWLS_QUEUE_NAME } from '../../src/crawls/crawls.constants.js';
import * as schema from '../../src/db/schema.js';
import { siteSchedulerId } from '../../src/sites/site-scheduler.service.js';
import { SitesRepository } from '../../src/sites/sites.repository.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

describe('SitesRepository Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let repo: SitesRepository;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    repo = new SitesRepository(db);
  });

  beforeEach(async () => {
    await db.delete(schema.sites);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates a site with schema defaults and explicit fields', async () => {
    const created = await repo.create({
      name: 'Docs Site',
      startUrl: 'https://docs.example.com/',
    });

    expect(created.id).toBeTypeOf('string');
    expect(created.name).toBe('Docs Site');
    expect(created.startUrl).toBe('https://docs.example.com/');
    expect(created.fetcherType).toBe('http');
    expect(created.cronExpression).toBeNull();
    expect(created.timezone).toBe('UTC');
    expect(created.maxDepth).toBe(3);
    expect(created.maxPages).toBe(200);
    expect(created.concurrency).toBe(5);
    expect(created.requestTimeoutMs).toBe(10000);
    expect(created.respectRobotsTxt).toBe(true);
    expect(created.retentionCount).toBe(10);
    expect(created.isActive).toBe(true);
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);
  });

  it('lists all sites ordered by createdAt descending', async () => {
    const first = await repo.create({
      name: 'First Site',
      startUrl: 'https://first.example.com/',
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await repo.create({
      name: 'Second Site',
      startUrl: 'https://second.example.com/',
      fetcherType: 'playwright',
      cronExpression: '0 2 * * *',
      timezone: 'America/New_York',
      maxDepth: 5,
      maxPages: 500,
      concurrency: 8,
      requestTimeoutMs: 15000,
      respectRobotsTxt: false,
      retentionCount: 20,
      isActive: false,
    });

    const listed = await repo.findAll();
    expect(listed.map((s) => s.id)).toEqual([second.id, first.id]);
    expect(listed[0]?.fetcherType).toBe('playwright');
    expect(listed[0]?.cronExpression).toBe('0 2 * * *');
    expect(listed[0]?.timezone).toBe('America/New_York');
  });

  it('finds a site by id or returns null when missing', async () => {
    const created = await repo.create({
      name: 'Target Site',
      startUrl: 'https://target.example.com/',
    });

    const found = await repo.findById(created.id);
    expect(found).toEqual(created);

    const missing = await repo.findById('00000000-0000-4000-8000-000000000000');
    expect(missing).toBeNull();
  });

  it('updates partial fields and refreshes updatedAt, or returns null when missing', async () => {
    const created = await repo.create({
      name: 'Original Name',
      startUrl: 'https://orig.example.com/',
      cronExpression: '0 1 * * *',
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    const updated = await repo.update(created.id, {
      name: 'Updated Name',
      cronExpression: null,
      maxDepth: 6,
    });

    expect(updated).not.toBeNull();
    expect(updated?.name).toBe('Updated Name');
    expect(updated?.startUrl).toBe('https://orig.example.com/');
    expect(updated?.cronExpression).toBeNull();
    expect(updated?.maxDepth).toBe(6);
    expect(updated?.updatedAt.getTime()).toBeGreaterThan(
      created.updatedAt.getTime(),
    );

    const missing = await repo.update('00000000-0000-4000-8000-000000000000', {
      name: 'Ghost',
    });
    expect(missing).toBeNull();
  });

  it('deletes a site by id or returns null when missing', async () => {
    const created = await repo.create({
      name: 'Delete Target',
      startUrl: 'https://delete.example.com/',
    });

    const deleted = await repo.delete(created.id);
    expect(deleted?.id).toBe(created.id);
    await expect(repo.findById(created.id)).resolves.toBeNull();

    const missing = await repo.delete('00000000-0000-4000-8000-000000000000');
    expect(missing).toBeNull();
  });
});

describe('Sites HTTP Integration (Create & Get)', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let app: NestExpressApplication;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
  });

  beforeEach(async () => {
    await db.delete(schema.sites);
    await db.delete(schema.refreshTokens);
    await db.delete(schema.users);

    process.env.NODE_ENV = 'test';
    process.env.PORT = '4106';
    process.env.DATABASE_URL = databaseUrl;
    process.env.REDIS_URL = redisUrl;
    process.env.JWT_SECRET = 'integration-test-jwt-secret-32-chars!!';
    process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
    process.env.ADMIN_EMAIL = 'admin@linkguard.local';
    process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
    process.env.PLAYWRIGHT_ENABLED = 'false';
    delete process.env.LINKGUARD_SKIP_BOOTSTRAP;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttpApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
    await pool.end();
  });

  it('requires authentication and supports POST -> GET list -> GET :id round-trip', async () => {
    await request(app.getHttpServer()).get('/api/sites').expect(401);

    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'admin@linkguard.local',
        password: 'correct-horse-battery-staple',
      })
      .expect(200);
    const { accessToken } = loginRes.body as { accessToken: string };

    await request(app.getHttpServer())
      .post('/api/sites')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Disabled Playwright',
        startUrl: 'https://spa.example.com',
        fetcherType: 'playwright',
      })
      .expect(400);

    const createRes = await request(app.getHttpServer())
      .post('/api/sites')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Example Docs',
        startUrl: 'https://docs.example.com/guide?utm_source=test&page=1#top',
        cronExpression: '0 3 * * *',
        timezone: 'America/New_York',
      })
      .expect(201);

    const created = createRes.body as { id: string; startUrl: string };
    expect(created.startUrl).toBe('https://docs.example.com/guide?page=1');

    const listRes = await request(app.getHttpServer())
      .get('/api/sites')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(listRes.body).toEqual({ items: [created] });

    const getRes = await request(app.getHttpServer())
      .get(`/api/sites/${created.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(getRes.body).toEqual(created);

    await request(app.getHttpServer())
      .get('/api/sites/00000000-0000-4000-8000-000000000099')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(404);
  });

  it('supports PATCH and DELETE round-trip and enforces cookie origin check on mutations', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'admin@linkguard.local',
        password: 'correct-horse-battery-staple',
      })
      .expect(200);
    const { accessToken } = loginRes.body as { accessToken: string };

    const createRes = await request(app.getHttpServer())
      .post('/api/sites')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Patch Target',
        startUrl: 'https://patch.example.com/',
        cronExpression: '0 4 * * *',
      })
      .expect(201);
    const created = createRes.body as { id: string };
    const crawlsQueue = app.get<Queue>(getQueueToken(CRAWLS_QUEUE_NAME));
    const schedulersAfterCreate = await crawlsQueue.getJobSchedulers();
    expect(schedulersAfterCreate.map((s) => s.key)).toContain(
      siteSchedulerId(created.id),
    );

    // Cross-origin cookie-authenticated PATCH is rejected with 403 FORBIDDEN
    await request(app.getHttpServer())
      .patch(`/api/sites/${created.id}`)
      .set('Cookie', `lg_access=${accessToken}`)
      .set('Origin', 'https://evil.example.com')
      .send({ name: 'Hijacked' })
      .expect(403);

    // Partial PATCH updates name, normalizes URL, and clears cronExpression
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/sites/${created.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Patched Site',
        startUrl: 'https://patch.example.com/v2?utm_medium=web#sec',
        cronExpression: null,
      })
      .expect(200);
    expect(patchRes.body).toMatchObject({
      id: created.id,
      name: 'Patched Site',
      startUrl: 'https://patch.example.com/v2',
      cronExpression: null,
    });
    const schedulersAfterPatch = await crawlsQueue.getJobSchedulers();
    expect(schedulersAfterPatch.map((s) => s.key)).not.toContain(
      siteSchedulerId(created.id),
    );

    // DELETE removes site and subsequent GET returns 404
    await request(app.getHttpServer())
      .delete(`/api/sites/${created.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/sites/${created.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(404);
  });
});
