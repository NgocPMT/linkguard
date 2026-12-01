import type { NestExpressApplication } from '@nestjs/platform-express';
import { ENV_CONFIG } from './config/app-config.module.js';
import type { EnvConfig } from './config/env.js';

/**
 * Applies shared HTTP configuration (global API prefix and reverse-proxy trust).
 */
export function configureHttpApp(app: NestExpressApplication): void {
  const config = app.get<EnvConfig>(ENV_CONFIG);
  app.setGlobalPrefix('api');
  app.set('trust proxy', config.TRUST_PROXY ? 1 : false);
}
