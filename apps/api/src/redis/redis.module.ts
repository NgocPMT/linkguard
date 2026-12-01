import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

/**
 * Provides a shared lazy-connecting Redis client for health checks and runtime
 * messaging, ensuring clean teardown on shutdown.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ENV_CONFIG],
      useFactory: (config: EnvConfig): Redis => {
        const client = new Redis(config.REDIS_URL, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          retryStrategy: (times) => Math.min(times * 100, 2000),
        });
        // Prevent Node unhandled 'error' crashes; callers inspect command failures.
        client.on('error', () => undefined);
        return client;
      },
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    if (this.redis.status === 'ready') {
      await this.redis.quit().catch(() => {
        this.redis.disconnect();
      });
      return;
    }
    this.redis.disconnect();
  }
}
