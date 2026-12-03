import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp } from '../../src/app.setup.js';
import {
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from '../../src/auth/auth.service.js';
import * as schema from '../../src/db/schema.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

describe('Auth HTTP Integration', () => {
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
    await db.delete(schema.refreshTokens);
    await db.delete(schema.users);

    process.env.NODE_ENV = 'test';
    process.env.PORT = '4105';
    process.env.DATABASE_URL = databaseUrl;
    process.env.REDIS_URL = redisUrl;
    process.env.JWT_SECRET = 'integration-test-jwt-secret-32-chars!!';
    process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
    process.env.ADMIN_EMAIL = 'admin@linkguard.local';
    process.env.ADMIN_PASSWORD = 'correct-horse-battery-staple';
    process.env.CORS_ORIGIN = 'https://app.linkguard.local';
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

  it('enforces auth globally, allows @Public routes, supports Bearer & cookies, and rotates/revokes refresh tokens', async () => {
    // 1. Public health route succeeds without auth
    await request(app.getHttpServer()).get('/api/health').expect(200);

    // 2. Protected route rejects unauthenticated requests
    const unauth = await request(app.getHttpServer())
      .get('/api/auth/me')
      .expect(401);
    expect(unauth.body).toMatchObject({ code: 'UNAUTHORIZED' });

    // 3. Login succeeds and sets cookies + returns tokens
    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'admin@linkguard.local',
        password: 'correct-horse-battery-staple',
      })
      .expect(200);

    const { accessToken, refreshToken, user } = loginRes.body as {
      accessToken: string;
      refreshToken: string;
      user: { id: string; email: string };
    };
    expect(user.email).toBe('admin@linkguard.local');
    const rawCookies = loginRes.headers['set-cookie'] as unknown;
    const cookies = Array.isArray(rawCookies) ? (rawCookies as string[]) : [];
    expect(cookies.some((c) => c.startsWith(`${ACCESS_COOKIE_NAME}=`))).toBe(
      true,
    );
    expect(cookies.some((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`))).toBe(
      true,
    );

    // 4. GET /api/auth/me succeeds with Bearer token
    const meBearer = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(meBearer.body).toEqual(user);

    // 5. GET /api/auth/me succeeds with lg_access cookie
    const meCookie = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Cookie', `${ACCESS_COOKIE_NAME}=${accessToken}`)
      .expect(200);
    expect(meCookie.body).toEqual(user);

    // 6. Refresh rotates token and extends sliding expiration
    const refreshRes = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken })
      .expect(200);
    const rotated = refreshRes.body as {
      accessToken: string;
      refreshToken: string;
    };
    expect(rotated.refreshToken).not.toBe(refreshToken);

    // 7. Reusing old refresh token returns 401 and revokes family
    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken: rotated.refreshToken })
      .expect(401);

    // 8. Login again and logout revokes refresh token
    const login2 = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'admin@linkguard.local',
        password: 'correct-horse-battery-staple',
      })
      .expect(200);
    const secondRefresh = (login2.body as { refreshToken: string })
      .refreshToken;

    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .send({ refreshToken: secondRefresh })
      .expect(204);

    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken: secondRefresh })
      .expect(401);
  });

  it('rate-limits POST /api/auth/login to 5 requests per 60s per IP and respects TRUST_PROXY', async () => {
    await app.close();
    process.env.TRUST_PROXY = 'true';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttpApp(app);
    await app.init();

    for (let i = 0; i < 5; i += 1) {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .set('X-Forwarded-For', '198.51.100.10')
        .send({
          email: 'admin@linkguard.local',
          password: 'wrong-password-123',
        })
        .expect(401);
    }

    const throttled = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Forwarded-For', '198.51.100.10')
      .send({
        email: 'admin@linkguard.local',
        password: 'correct-horse-battery-staple',
      })
      .expect(429);

    expect(throttled.body).toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      path: '/api/auth/login',
    });

    // Different client IP via X-Forwarded-For is not rate-limited
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Forwarded-For', '198.51.100.20')
      .send({
        email: 'admin@linkguard.local',
        password: 'correct-horse-battery-staple',
      })
      .expect(200);

    // Non-login endpoints are not throttled by login's guard
    for (let i = 0; i < 6; i += 1) {
      await request(app.getHttpServer())
        .get('/api/health')
        .set('X-Forwarded-For', '198.51.100.10')
        .expect(200);
    }
  });
});
