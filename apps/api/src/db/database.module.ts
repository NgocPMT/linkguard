import { Global, Module } from '@nestjs/common';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import * as schema from './schema.js';

@Global()
@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ENV_CONFIG],
      useFactory: (config: EnvConfig) => ({
        drizzle,
        connection: config.DATABASE_URL,
        schema,
      }),
    }),
  ],
  exports: [DrizzleModule],
})
export class DatabaseModule {}
