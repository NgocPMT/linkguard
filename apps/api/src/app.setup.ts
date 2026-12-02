import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { ENV_CONFIG } from './config/app-config.module.js';
import type { EnvConfig } from './config/env.js';

/**
 * Applies shared HTTP configuration (global API prefix, proxy trust, cookies, and CORS).
 */
export function configureHttpApp(app: NestExpressApplication): void {
  const config = app.get<EnvConfig>(ENV_CONFIG);
  app.setGlobalPrefix('api');
  app.set('trust proxy', config.TRUST_PROXY ? 1 : false);
  app.use(cookieParser());

  if (config.CORS_ORIGIN) {
    app.enableCors({
      origin: config.CORS_ORIGIN,
      credentials: true,
    });
  }
}
