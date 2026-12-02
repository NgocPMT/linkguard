import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../app.module.js';
import { configureHttpApp } from '../app.setup.js';
import { buildOpenApiDocument } from './openapi.js';

function ensureOfflineGenerateEnv(): void {
  process.env.DATABASE_URL ??=
    'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';
  process.env.REDIS_URL ??= 'redis://localhost:6379';
  process.env.JWT_SECRET ??= 'openapi-generation-placeholder-secret-0000';
  process.env.ENCRYPTION_KEY ??= '0'.repeat(64);
  process.env.ADMIN_EMAIL ??= 'admin@linkguard.local';
  process.env.ADMIN_PASSWORD ??= 'openapi-placeholder-password';
  process.env.LINKGUARD_SKIP_BOOTSTRAP ??= 'true';
}

async function generate(): Promise<void> {
  ensureOfflineGenerateEnv();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: false,
  });
  configureHttpApp(app);
  await app.init();

  try {
    const document = buildOpenApiDocument(app);
    const outPath = path.resolve(import.meta.dirname, '../../openapi.json');
    await writeFile(outPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  } finally {
    await app.close();
  }
}

await generate();
