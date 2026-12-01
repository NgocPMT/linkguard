import { Inject, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { LinkGuardDb } from '../db/index.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';

export const HEALTH_CHECK_TIMEOUT_MS = Symbol('HEALTH_CHECK_TIMEOUT_MS');

export type DependencyStatus = 'up' | 'down';

export interface HealthCheckResult {
  status: 'ok' | 'error';
  db: DependencyStatus;
  redis: DependencyStatus;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Health check timed out after ${String(ms)}ms`));
    }, ms);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Checks PostgreSQL and Redis connectivity concurrently with a bounded timeout.
 */
@Injectable()
export class HealthService {
  constructor(
    @InjectDrizzle() private readonly db: LinkGuardDb,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(HEALTH_CHECK_TIMEOUT_MS) private readonly timeoutMs: number,
  ) {}

  async check(): Promise<HealthCheckResult> {
    const [db, redis] = await Promise.all([this.checkDb(), this.checkRedis()]);

    return {
      status: db === 'up' && redis === 'up' ? 'ok' : 'error',
      db,
      redis,
    };
  }

  private async checkDb(): Promise<DependencyStatus> {
    try {
      await withTimeout(this.db.execute(sql`SELECT 1`), this.timeoutMs);
      return 'up';
    } catch {
      return 'down';
    }
  }

  private async checkRedis(): Promise<DependencyStatus> {
    try {
      const pong = await withTimeout(this.redis.ping(), this.timeoutMs);
      return pong === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }
}
