import { Test } from '@nestjs/testing';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller.js';
import {
  HEALTH_CHECK_TIMEOUT_MS,
  HealthService,
  type HealthCheckResult,
} from './health.service.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';

interface MockDb {
  execute: ReturnType<typeof vi.fn>;
}

interface MockRedis {
  ping: ReturnType<typeof vi.fn>;
}

describe('HealthService & HealthController', () => {
  function createHealthService(options: {
    dbExecute?: () => Promise<unknown>;
    redisPing?: () => Promise<string>;
    timeoutMs?: number;
  }) {
    const db: MockDb = {
      execute: vi.fn(options.dbExecute ?? (() => Promise.resolve([]))),
    };
    const redis: MockRedis = {
      ping: vi.fn(options.redisPing ?? (() => Promise.resolve('PONG'))),
    };
    return {
      db,
      redis,
      service: new HealthService(
        db as never,
        redis as never,
        options.timeoutMs ?? 200,
      ),
    };
  }

  it('returns ok when both postgres and redis respond', async () => {
    const { service } = createHealthService({});

    await expect(service.check()).resolves.toEqual({
      status: 'ok',
      db: 'up',
      redis: 'up',
    });
  });

  it('returns error with db down when postgres check fails', async () => {
    const { service } = createHealthService({
      dbExecute: () => Promise.reject(new Error('connection refused')),
    });

    await expect(service.check()).resolves.toEqual({
      status: 'error',
      db: 'down',
      redis: 'up',
    });
  });

  it('returns error with redis down when redis ping fails', async () => {
    const { service } = createHealthService({
      redisPing: () => Promise.reject(new Error('ECONNREFUSED')),
    });

    await expect(service.check()).resolves.toEqual({
      status: 'error',
      db: 'up',
      redis: 'down',
    });
  });

  it('marks a hanging dependency as down after timeout', async () => {
    const { service } = createHealthService({
      dbExecute: () => new Promise(() => {}),
      redisPing: () => Promise.resolve('PONG'),
      timeoutMs: 30,
    });

    await expect(service.check()).resolves.toEqual({
      status: 'error',
      db: 'down',
      redis: 'up',
    });
  });

  it('responds with 200 on ok and 503 with dependency status on failure over HTTP', async () => {
    const checkMock = vi.fn<() => Promise<HealthCheckResult>>();

    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: HealthService,
          useValue: { check: checkMock },
        },
        {
          provide: HEALTH_CHECK_TIMEOUT_MS,
          useValue: 50,
        },
        {
          provide: REDIS_CLIENT,
          useValue: {},
        },
      ],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    try {
      checkMock.mockResolvedValueOnce({
        status: 'ok',
        db: 'up',
        redis: 'up',
      });
      await request(app.getHttpServer())
        .get('/api/health')
        .expect(200)
        .expect({ status: 'ok', db: 'up', redis: 'up' });

      checkMock.mockResolvedValueOnce({
        status: 'error',
        db: 'up',
        redis: 'down',
      });
      await request(app.getHttpServer())
        .get('/api/health')
        .expect(503)
        .expect({ status: 'error', db: 'up', redis: 'down' });
    } finally {
      await app.close();
    }
  });
});
