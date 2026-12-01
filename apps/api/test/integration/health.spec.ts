import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp } from '../../src/app.setup.js';
import { HEALTH_CHECK_TIMEOUT_MS } from '../../src/health/health.service.js';

const TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL:
    process.env.DATABASE_URL ??
    'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard',
  REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
  JWT_SECRET: process.env.JWT_SECRET ?? 'integration-test-secret-at-least-32',
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY ?? '0'.repeat(64),
  ADMIN_EMAIL: process.env.ADMIN_EMAIL ?? 'admin@linkguard.local',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD ?? 'integration-password-123',
};

describe('GET /api/health Integration', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
  });

  it('returns 200 ok when Postgres and Redis are reachable', async () => {
    Object.assign(process.env, TEST_ENV);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttpApp(app);
    await app.init();

    try {
      await request(app.getHttpServer())
        .get('/api/health')
        .expect(200)
        .expect({ status: 'ok', db: 'up', redis: 'up' });
    } finally {
      await app.close();
    }
  });

  it('returns 503 with dependency status when Redis is unreachable', async () => {
    Object.assign(process.env, TEST_ENV, {
      REDIS_URL: 'redis://127.0.0.1:59999',
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(HEALTH_CHECK_TIMEOUT_MS)
      .useValue(250)
      .compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttpApp(app);
    await app.init();

    try {
      await request(app.getHttpServer())
        .get('/api/health')
        .expect(503)
        .expect({ status: 'error', db: 'up', redis: 'down' });
    } finally {
      await app.close();
    }
  });
});
