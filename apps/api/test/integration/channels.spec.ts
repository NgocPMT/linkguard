import { createHmac } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp } from '../../src/app.setup.js';
import { ChannelsRepository } from '../../src/channels/channels.repository.js';
import * as schema from '../../src/db/schema.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

describe('ChannelsRepository Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let repo: ChannelsRepository;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    repo = new ChannelsRepository(db);
  });

  beforeEach(async () => {
    await db.delete(schema.notificationChannels);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates, lists, finds, updates, and deletes notification channels', async () => {
    const created = await repo.create({
      name: 'Ops Discord',
      type: 'discord',
      encryptedConfig: 'iv:tag:cipher',
      isEnabled: true,
    });

    expect(created.id).toBeTypeOf('string');
    expect(created.name).toBe('Ops Discord');
    expect(created.type).toBe('discord');
    expect(created.encryptedConfig).toBe('iv:tag:cipher');
    expect(created.isEnabled).toBe(true);

    const found = await repo.findById(created.id);
    expect(found).toEqual(created);
    expect(
      await repo.findById('00000000-0000-4000-8000-000000000000'),
    ).toBeNull();

    const second = await repo.create({
      name: 'Ops Slack',
      type: 'slack',
      encryptedConfig: 'iv2:tag2:cipher2',
      isEnabled: false,
    });

    const list = await repo.findAll();
    expect(list.map((item) => item.id)).toEqual([second.id, created.id]);

    const existing = await repo.findExistingIds([
      created.id,
      '00000000-0000-4000-8000-000000000000',
    ]);
    expect(existing).toEqual([created.id]);
    expect(await repo.findExistingIds([])).toEqual([]);

    const updated = await repo.update(created.id, {
      name: 'Ops Discord Renamed',
      isEnabled: false,
    });
    expect(updated?.name).toBe('Ops Discord Renamed');
    expect(updated?.isEnabled).toBe(false);
    expect(updated?.encryptedConfig).toBe('iv:tag:cipher');
    expect(
      await repo.update('00000000-0000-4000-8000-000000000000', {
        name: 'Missing',
      }),
    ).toBeNull();

    expect(await repo.delete(created.id)).toBe(true);
    expect(await repo.delete(created.id)).toBe(false);
    expect(await repo.findById(created.id)).toBeNull();
  });
});

describe('Channels HTTP Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let app: NestExpressApplication | undefined;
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
    await db.delete(schema.notificationChannels);
    await db.delete(schema.refreshTokens);
    await db.delete(schema.users);

    process.env.NODE_ENV = 'test';
    process.env.PORT = '4107';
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

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  afterAll(async () => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
    await pool.end();
  });

  it('requires auth, encrypts secrets in postgres, masks responses, and supports CRUD', async () => {
    if (!app) {
      throw new Error('App not initialized');
    }

    await request(app.getHttpServer()).get('/api/channels').expect(401);

    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'admin@linkguard.local',
        password: 'correct-horse-battery-staple',
      })
      .expect(200);
    const { accessToken } = loginRes.body as { accessToken: string };

    const createRes = await request(app.getHttpServer())
      .post('/api/channels')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Ops Telegram',
        type: 'telegram',
        config: {
          botToken: '123456789:ABC-DEF-SECRET-9876',
          chatId: '-100555555',
        },
      })
      .expect(201);

    const created = createRes.body as {
      id: string;
      name: string;
      config: { botToken: string; chatId: string };
    };
    expect(created.config).toEqual({
      botToken: '****9876',
      chatId: '-100555555',
    });

    const [dbRow] = await db
      .select()
      .from(schema.notificationChannels)
      .where(eq(schema.notificationChannels.id, created.id));
    expect(dbRow?.encryptedConfig).toBeDefined();
    expect(dbRow?.encryptedConfig).not.toContain('ABC-DEF-SECRET-9876');
    expect(dbRow?.encryptedConfig.split(':')).toHaveLength(3);

    const listRes = await request(app.getHttpServer())
      .get('/api/channels')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(listRes.body).toEqual({ items: [created] });

    const patchRes = await request(app.getHttpServer())
      .patch(`/api/channels/${created.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Ops Telegram Updated',
        isEnabled: false,
      })
      .expect(200);
    expect(patchRes.body.name).toBe('Ops Telegram Updated');
    expect(patchRes.body.isEnabled).toBe(false);
    expect(patchRes.body.config).toEqual({
      botToken: '****9876',
      chatId: '-100555555',
    });

    await request(app.getHttpServer())
      .delete(`/api/channels/${created.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(204);

    await request(app.getHttpServer())
      .delete(`/api/channels/${created.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(404);
  });

  it('replaces site channel subscriptions via PUT /api/sites/:id/channels', async () => {
    if (!app) {
      throw new Error('App not initialized');
    }

    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'admin@linkguard.local',
        password: 'correct-horse-battery-staple',
      })
      .expect(200);
    const { accessToken } = loginRes.body as { accessToken: string };

    const siteRes = await request(app.getHttpServer())
      .post('/api/sites')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Monitored Docs',
        startUrl: 'https://docs.example.com',
      })
      .expect(201);
    const siteId = (siteRes.body as { id: string }).id;

    const chanRes = await request(app.getHttpServer())
      .post('/api/channels')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Ops Webhook',
        type: 'webhook',
        config: { url: 'https://hooks.example.com/notify', secret: 's3cr3t' },
      })
      .expect(201);
    const channelId = (chanRes.body as { id: string }).id;

    await request(app.getHttpServer())
      .put(`/api/sites/${siteId}/channels`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        channelIds: [channelId, '00000000-0000-4000-8000-000000000000'],
      })
      .expect(400);

    await request(app.getHttpServer())
      .put('/api/sites/00000000-0000-4000-8000-000000000000/channels')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ channelIds: [channelId] })
      .expect(404);

    const replaceRes = await request(app.getHttpServer())
      .put(`/api/sites/${siteId}/channels`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ channelIds: [channelId, channelId] })
      .expect(200);
    expect(replaceRes.body).toEqual({
      siteId,
      channelIds: [channelId],
    });

    const clearRes = await request(app.getHttpServer())
      .put(`/api/sites/${siteId}/channels`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ channelIds: [] })
      .expect(200);
    expect(clearRes.body).toEqual({
      siteId,
      channelIds: [],
    });
  });

  it('delivers signed test webhook via POST /api/channels/:id/test and maps errors to 502', async () => {
    if (!app) {
      throw new Error('App not initialized');
    }

    let nextStatus = 200;
    let receivedHeaders: http.IncomingHttpHeaders = {};
    let receivedBody = '';

    const server = http.createServer((req, res) => {
      receivedHeaders = req.headers;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedBody = Buffer.concat(chunks).toString('utf8');
        res.statusCode = nextStatus;
        res.end(nextStatus === 200 ? 'ok' : 'downstream error');
      });
    });

    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind test HTTP server');
    }

    try {
      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          email: 'admin@linkguard.local',
          password: 'correct-horse-battery-staple',
        })
        .expect(200);
      const { accessToken } = loginRes.body as { accessToken: string };

      const secret = 'integration-hmac-secret';
      const chanRes = await request(app.getHttpServer())
        .post('/api/channels')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: 'Local Test Webhook',
          type: 'webhook',
          isEnabled: false,
          config: {
            url: `http://127.0.0.1:${address.port}/hook`,
            secret,
          },
        })
        .expect(201);
      const channelId = (chanRes.body as { id: string }).id;

      const testRes = await request(app.getHttpServer())
        .post(`/api/channels/${channelId}/test`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(testRes.body.ok).toBe(true);
      expect(testRes.body.latencyMs).toBeTypeOf('number');

      const expectedSig = createHmac('sha256', secret)
        .update(receivedBody)
        .digest('hex');
      expect(receivedHeaders['x-linkguard-event']).toBe('channel.test');
      expect(receivedHeaders['x-linkguard-signature-256']).toBe(
        `sha256=${expectedSig}`,
      );

      nextStatus = 500;
      const failRes = await request(app.getHttpServer())
        .post(`/api/channels/${channelId}/test`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(502);
      expect(failRes.body.code).toBe('CHANNEL_DELIVERY_FAILED');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
