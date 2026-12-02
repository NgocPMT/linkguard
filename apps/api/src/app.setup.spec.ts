import { Controller, Get, Req } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from './app.module.js';
import { configureHttpApp } from './app.setup.js';
import { Public } from './auth/public.decorator.js';
import { ENV_CONFIG } from './config/app-config.module.js';
import type { EnvConfig } from './config/env.js';

@Public()
@Controller('probe')
class ProbeController {
  @Get('ip')
  getIp(@Req() req: Request): { ip: string | undefined } {
    return { ip: req.ip };
  }

  @Get('cookies')
  getCookies(@Req() req: Request): {
    cookies: Record<string, string> | undefined;
  } {
    return { cookies: req.cookies as Record<string, string> | undefined };
  }
}

const VALID_TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '4100',
  DATABASE_URL: 'postgresql://linkguard:pass@localhost:5432/linkguard',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'b'.repeat(32),
  ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
  ADMIN_EMAIL: 'admin@linkguard.local',
  ADMIN_PASSWORD: 'strong-password-123',
  LINKGUARD_SKIP_BOOTSTRAP: 'true',
};

describe('App setup & ConfigModule wiring', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
  });

  it('rejects AppModule startup when required environment variables are missing', async () => {
    delete process.env.DATABASE_URL;
    delete process.env.JWT_SECRET;
    process.env.NODE_ENV = 'test';

    await expect(
      Test.createTestingModule({
        imports: [AppModule],
      }).compile(),
    ).rejects.toThrow();
  });

  it('provides validated EnvConfig via ConfigService and sets /api prefix with trust proxy enabled', async () => {
    Object.assign(process.env, VALID_TEST_ENV, { TRUST_PROXY: 'true' });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    }).compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttpApp(app);
    await app.init();

    try {
      const config = moduleRef.get<EnvConfig>(ENV_CONFIG);
      expect(config.PORT).toBe(4100);
      expect(config.TRUST_PROXY).toBe(true);

      await request(app.getHttpServer())
        .get('/api/probe/ip')
        .set('X-Forwarded-For', '203.0.113.42')
        .expect(200)
        .expect({ ip: '203.0.113.42' });

      await request(app.getHttpServer()).get('/probe/ip').expect(404);
    } finally {
      await app.close();
    }
  });

  it('does not trust X-Forwarded-For when TRUST_PROXY is false', async () => {
    Object.assign(process.env, VALID_TEST_ENV, { TRUST_PROXY: 'false' });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    }).compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttpApp(app);
    await app.init();

    try {
      const response = await request(app.getHttpServer())
        .get('/api/probe/ip')
        .set('X-Forwarded-For', '203.0.113.42')
        .expect(200);

      expect((response.body as { ip?: string }).ip).not.toBe('203.0.113.42');
    } finally {
      await app.close();
    }
  });

  it('parses cookies and enables CORS with credentials when CORS_ORIGIN is set', async () => {
    Object.assign(process.env, VALID_TEST_ENV, {
      CORS_ORIGIN: 'https://app.example.com',
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    }).compile();

    const app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttpApp(app);
    await app.init();

    try {
      const response = await request(app.getHttpServer())
        .get('/api/probe/cookies')
        .set('Cookie', 'lg_access=abc123')
        .set('Origin', 'https://app.example.com')
        .expect(200);

      expect(response.body).toEqual({ cookies: { lg_access: 'abc123' } });
      expect(response.headers['access-control-allow-origin']).toBe(
        'https://app.example.com',
      );
      expect(response.headers['access-control-allow-credentials']).toBe('true');
    } finally {
      await app.close();
    }
  });
});
