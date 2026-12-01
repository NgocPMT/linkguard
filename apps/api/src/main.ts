import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { configureHttpApp } from './app.setup.js';
import { ENV_CONFIG } from './config/app-config.module.js';
import type { EnvConfig } from './config/env.js';
import { buildOpenApiDocument } from './openapi/openapi.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureHttpApp(app);

  const openApiDocument = buildOpenApiDocument(app);
  SwaggerModule.setup('api/docs', app, openApiDocument);

  const config = app.get<EnvConfig>(ENV_CONFIG);
  await app.listen(config.PORT);
}
await bootstrap();
