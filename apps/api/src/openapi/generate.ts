import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { buildOpenApiDocument } from './openapi.js';

async function generate(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: false });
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
