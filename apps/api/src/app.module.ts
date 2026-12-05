import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { AuthModule } from './auth/auth.module.js';
import { ChannelsModule } from './channels/channels.module.js';
import { HttpErrorFilter } from './common/filters/http-error.filter.js';
import { AppValidationPipe } from './common/pipes/app-validation.pipe.js';
import { AppConfigModule, ENV_CONFIG } from './config/app-config.module.js';
import type { EnvConfig } from './config/env.js';
import { CrawlsModule } from './crawls/crawls.module.js';
import { DatabaseModule } from './db/database.module.js';
import { HealthModule } from './health/health.module.js';
import { RedisModule } from './redis/redis.module.js';
import { SitesModule } from './sites/sites.module.js';

function buildBullConnection(redisUrl: string, lazyConnect: boolean) {
  const parsed = new URL(redisUrl);
  const dbPath = parsed.pathname.replace(/^\//, '');
  const db = dbPath ? Number.parseInt(dbPath, 10) : undefined;
  return {
    host: parsed.hostname || '127.0.0.1',
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: Number.isInteger(db) ? db : undefined,
    tls: parsed.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
    lazyConnect,
    ...(process.env.NODE_ENV === 'test'
      ? { retryStrategy: (times: number) => (times > 2 ? null : 50) }
      : {}),
  };
}

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    RedisModule,
    BullModule.forRootAsync({
      inject: [ENV_CONFIG],
      useFactory: (config: EnvConfig) => {
        const skipWorkers = process.env.LINKGUARD_SKIP_BOOTSTRAP === 'true';
        return {
          connection: buildBullConnection(config.REDIS_URL, skipWorkers),
          extraOptions: {
            manualRegistration: skipWorkers,
          },
        };
      },
    }),
    HealthModule,
    AuthModule,
    SitesModule,
    ChannelsModule,
    CrawlsModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useClass: AppValidationPipe,
    },
    {
      provide: APP_FILTER,
      useClass: HttpErrorFilter,
    },
  ],
})
export class AppModule {}
