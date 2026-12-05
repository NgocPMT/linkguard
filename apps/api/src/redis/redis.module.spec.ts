import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { REDIS_CLIENT, RedisModule } from './redis.module.js';

const TEST_ENV: EnvConfig = {
  NODE_ENV: 'test',
  PORT: 3000,
  DATABASE_URL: 'postgresql://linkguard:pass@localhost:5432/linkguard',
  REDIS_URL: 'redis://127.0.0.1:6379',
  JWT_SECRET: 'a'.repeat(32),
  JWT_TTL_SECONDS: 900,
  REFRESH_TOKEN_TTL_SECONDS: 604800,
  ENCRYPTION_KEY: '0'.repeat(64),
  ADMIN_EMAIL: 'admin@linkguard.local',
  ADMIN_PASSWORD: 'strong-password-123',
  TRUST_PROXY: false,
  COOKIE_SECURE: 'auto',
  PLAYWRIGHT_ENABLED: false,
  ALLOW_PRIVATE_NETWORKS: true,
};

describe('RedisModule', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs client error events via Nest Logger instead of crashing or swallowing', async () => {
    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const moduleRef = await Test.createTestingModule({
      imports: [RedisModule],
    })
      .useMocker((token) => {
        if (token === ENV_CONFIG) {
          return TEST_ENV;
        }
        return undefined;
      })
      .compile();

    const client = moduleRef.get<Redis>(REDIS_CLIENT);

    try {
      const socketError = new Error('connect ECONNREFUSED 127.0.0.1:6379');
      expect(() => client.emit('error', socketError)).not.toThrow();

      expect(errorSpy).toHaveBeenCalledWith(
        'Redis connection error',
        expect.stringContaining('ECONNREFUSED'),
      );
    } finally {
      await moduleRef.close();
    }
  });
});
