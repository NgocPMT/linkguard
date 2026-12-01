import {
  createChannelSchema,
  createSiteSchema,
  graphQuerySchema,
  listCrawlsQuerySchema,
  loginSchema,
  updateChannelSchema,
  updateSiteChannelsSchema,
  updateSiteSchema,
} from '@linkguard/shared';
import type { INestApplication } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { z } from 'zod';

type OpenApiSchemaObject = Exclude<
  NonNullable<NonNullable<OpenAPIObject['components']>['schemas']>[string],
  { $ref: string }
>;

const SHARED_SCHEMAS: Record<string, z.ZodType> = {
  LoginInput: loginSchema,
  CreateSiteInput: createSiteSchema,
  UpdateSiteInput: updateSiteSchema,
  UpdateSiteChannelsInput: updateSiteChannelsSchema,
  CreateChannelInput: createChannelSchema,
  UpdateChannelInput: updateChannelSchema,
  ListCrawlsQuery: listCrawlsQuerySchema,
  GraphQuery: graphQuerySchema,
};

/**
 * Converts a Zod v4 schema into an OpenAPI 3.0 SchemaObject.
 */
export function zodToOpenApiSchema(schema: z.ZodType): OpenApiSchemaObject {
  const jsonSchema = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
  }) as Record<string, unknown>;
  delete jsonSchema['$schema'];
  return jsonSchema as OpenApiSchemaObject;
}

/**
 * Builds the base Swagger/OpenAPI configuration for LinkGuard.
 */
export function createSwaggerConfig(): Omit<OpenAPIObject, 'paths'> {
  return new DocumentBuilder()
    .setTitle('LinkGuard API')
    .setDescription('Self-hosted broken link checker & site graph API')
    .setVersion('0.0.1')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      'bearer',
    )
    .addCookieAuth(
      'lg_session',
      {
        type: 'apiKey',
        in: 'cookie',
        name: 'lg_session',
      },
      'lg_session',
    )
    .build();
}

/**
 * Generates the OpenAPI document for the NestJS app and registers shared Zod schemas.
 */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const document = SwaggerModule.createDocument(app, createSwaggerConfig());
  document.components ??= {};
  document.components.schemas ??= {};

  for (const [name, zodSchema] of Object.entries(SHARED_SCHEMAS)) {
    document.components.schemas[name] = zodToOpenApiSchema(zodSchema);
  }

  return document;
}
