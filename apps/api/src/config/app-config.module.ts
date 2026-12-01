import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { type EnvConfig, validateEnv } from './env.js';

export const ENV_CONFIG = Symbol('ENV_CONFIG');

/**
 * Loads `.env` configuration (outside tests) and validates environment
 * variables on container startup.
 */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),
  ],
  providers: [
    {
      provide: ENV_CONFIG,
      useFactory: (): EnvConfig => validateEnv(process.env),
    },
  ],
  exports: [ENV_CONFIG],
})
export class AppConfigModule {}
