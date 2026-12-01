import { Test } from '@nestjs/testing';
import {
  createChannelSchema,
  createSiteSchema,
  loginSchema,
} from '@linkguard/shared';
import { describe, expect, it } from 'vitest';
import { AppController } from '../app.controller.js';
import { AppService } from '../app.service.js';
import {
  buildOpenApiDocument,
  createSwaggerConfig,
  zodToOpenApiSchema,
} from './openapi.js';

describe('OpenAPI helpers', () => {
  describe('zodToOpenApiSchema', () => {
    it('converts Zod v4 object schemas to OpenAPI 3.0 schemas without $schema', () => {
      const schema = zodToOpenApiSchema(createSiteSchema);

      expect(schema).not.toHaveProperty('$schema');
      expect(schema.type).toBe('object');
      expect(schema.properties).toBeDefined();
      expect(schema.required).toEqual(
        expect.arrayContaining(['name', 'startUrl']),
      );
    });

    it('converts discriminated union schemas like createChannelSchema', () => {
      const schema = zodToOpenApiSchema(createChannelSchema);

      expect(schema).not.toHaveProperty('$schema');
      expect(schema.oneOf ?? schema.anyOf).toBeDefined();
    });

    it('converts loginSchema with email format', () => {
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
    it('generates an OpenAPI document with paths and shared component schemas', async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [AppController],
        providers: [AppService],
      }).compile();

      const app = moduleRef.createNestApplication();
      await app.init();

      try {
        const doc = buildOpenApiDocument(app);

        expect(doc.openapi).toMatch(/^3\./);
        expect(doc.paths).toHaveProperty('/');
        expect(doc.components?.schemas).toHaveProperty('LoginInput');
        expect(doc.components?.schemas).toHaveProperty('CreateSiteInput');
        expect(doc.components?.schemas).toHaveProperty('CreateChannelInput');
      } finally {
        await app.close();
      }
    });
  });
});
