import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { buildOpenApiDocument } from './openapi/openapi.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const openApiDocument = buildOpenApiDocument(app);
  SwaggerModule.setup('api/docs', app, openApiDocument);

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
