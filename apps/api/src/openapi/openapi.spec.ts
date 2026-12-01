import { Controller, Get } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  buildOpenApiDocument,
  createSwaggerConfig,
  zodToOpenApiSchema,
} from './openapi.js';

@Controller('ping')
class PingController {
  @Get()
  ping(): string {
    return 'pong';
  }
}

describe('OpenAPI helpers', () => {
  describe('zodToOpenApiSchema', () => {
    it('converts Zod v4 object schemas to OpenAPI 3.0 schemas without $schema', () => {
      const siteSchema = z.object({
        name: z.string().min(1).max(100),
        startUrl: z.url(),
        maxDepth: z.number().int().min(0).max(10).default(3),
      });

      const schema = zodToOpenApiSchema(siteSchema);

      expect(schema).not.toHaveProperty('$schema');
      expect(schema.type).toBe('object');
      expect(schema.properties).toBeDefined();
      expect(schema.required).toEqual(
        expect.arrayContaining(['name', 'startUrl']),
      );
    });

    it('converts discriminated union schemas', () => {
      const channelSchema = z.discriminatedUnion('type', [
        z.object({ type: z.literal('discord'), webhookUrl: z.url() }),
        z.object({ type: z.literal('telegram'), chatId: z.string() }),
      ]);

      const schema = zodToOpenApiSchema(channelSchema);

      expect(schema).not.toHaveProperty('$schema');
      expect(schema.oneOf ?? schema.anyOf).toBeDefined();
    });

    it('preserves email format from Zod v4 schemas', () => {
      const loginSchema = z.object({
        email: z.email(),
        password: z.string().min(1),
      });

      const schema = zodToOpenApiSchema(loginSchema);
      const emailProp = schema.properties?.['email'] as
        | { format?: string }
        | undefined;

      expect(emailProp?.format).toBe('email');
    });
  });

  describe('createSwaggerConfig', () => {
    it('configures LinkGuard title, bearer auth, and lg_session cookie auth', () => {
      const config = createSwaggerConfig();

      expect(config.info.title).toBe('LinkGuard API');
      expect(config.components?.securitySchemes).toHaveProperty('bearer');
      expect(config.components?.securitySchemes).toHaveProperty('lg_session');
    });
  });

  describe('buildOpenApiDocument', () => {
    it('generates an OpenAPI document with paths and security schemes', async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [PingController],
      }).compile();

      const app = moduleRef.createNestApplication();
      await app.init();

      try {
        const doc = buildOpenApiDocument(app);

        expect(doc.openapi).toMatch(/^3\./);
        expect(doc.paths).toHaveProperty('/ping');
        expect(doc.components?.securitySchemes).toHaveProperty('bearer');
        expect(doc.components?.securitySchemes).toHaveProperty('lg_session');
      } finally {
        await app.close();
      }
    });
  });
});
