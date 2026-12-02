import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppValidationPipe } from '../pipes/app-validation.pipe.js';
import { HttpErrorFilter } from './http-error.filter.js';

const CreateProbeSchema = z.object({
  name: z.string().min(1),
  startUrl: z.url(),
});

const UuidParamSchema = z.uuid();

@Controller('test-errors')
class TestErrorsController {
  @Post('validate')
  validateBody(@Body({ schema: CreateProbeSchema }) body: unknown): unknown {
    return body;
  }

  @Get('items/:id')
  getParam(@Param('id', { schema: UuidParamSchema }) id: string): {
    id: string;
  } {
    return { id };
  }

  @Get('not-found')
  throwNotFound(): never {
    throw new NotFoundException('Site not found');
  }

  @Get('unauthorized')
  throwUnauthorized(): never {
    throw new UnauthorizedException('Invalid email or password');
  }

  @Get('conflict-domain')
  throwDomainConflict(): never {
    throw new ConflictException({
      code: 'CRAWL_ALREADY_ACTIVE',
      message: 'A crawl is already queued or running for this site',
    });
  }

  @Get('rate-limited')
  throwRateLimit(): never {
    throw new HttpException(
      {
        code: 'RATE_LIMITED',
        message: 'Too many login attempts, try again later',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  @Get('bad-gateway')
  throwBadGateway(): never {
    throw new BadGatewayException({
      code: 'CHANNEL_DELIVERY_FAILED',
      message: 'Webhook returned HTTP 500',
    });
  }

  @Get('bad-request-array')
  throwBadRequestArray(): never {
    throw new BadRequestException(['first error', 'second error']);
  }

  @Get('unhandled')
  throwUnhandled(): never {
    throw new Error('sensitive internal database password string');
  }
}

describe('HttpErrorFilter & AppValidationPipe', () => {
  async function createTestApp() {
    const moduleRef = await Test.createTestingModule({
      controllers: [TestErrorsController],
    }).compile();

    const app = moduleRef.createNestApplication();
    app.useGlobalPipes(new AppValidationPipe());
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
    return app;
  }

  it('formats Zod body validation errors as 400 VALIDATION_ERROR with details', async () => {
    const app = await createTestApp();
    try {
      const res = await request(app.getHttpServer())
        .post('/test-errors/validate')
        .send({ name: '', startUrl: 'not-a-url' })
        .expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        path: '/test-errors/validate',
      });
      expect(res.body.details).toEqual([
        expect.stringContaining('name:'),
        expect.stringContaining('startUrl:'),
      ]);
      expect(typeof res.body.timestamp).toBe('string');
      expect(Number.isNaN(Date.parse(res.body.timestamp as string))).toBe(
        false,
      );
    } finally {
      await app.close();
    }
  });

  it('formats invalid route params via StandardSchemaValidationPipe into VALIDATION_ERROR', async () => {
    const app = await createTestApp();
    try {
      const res = await request(app.getHttpServer())
        .get('/test-errors/items/not-a-uuid')
        .expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        path: '/test-errors/items/not-a-uuid',
      });
      expect(Array.isArray(res.body.details)).toBe(true);
      expect(res.body.details.length).toBeGreaterThan(0);
    } finally {
      await app.close();
    }
  });

  it('normalizes built-in Nest HttpExceptions with default domain error codes', async () => {
    const app = await createTestApp();
    try {
      const notFound = await request(app.getHttpServer())
        .get('/test-errors/not-found')
        .expect(404);
      expect(notFound.body).toMatchObject({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Site not found',
        path: '/test-errors/not-found',
      });
      expect(notFound.body).not.toHaveProperty('details');

      const unauthorized = await request(app.getHttpServer())
        .get('/test-errors/unauthorized')
        .expect(401);
      expect(unauthorized.body).toMatchObject({
        statusCode: 401,
        code: 'UNAUTHORIZED',
        message: 'Invalid email or password',
        path: '/test-errors/unauthorized',
      });
    } finally {
      await app.close();
    }
  });

  it('preserves explicit domain error codes such as CRAWL_ALREADY_ACTIVE, RATE_LIMITED, and CHANNEL_DELIVERY_FAILED', async () => {
    const app = await createTestApp();
    try {
      const conflict = await request(app.getHttpServer())
        .get('/test-errors/conflict-domain')
        .expect(409);
      expect(conflict.body).toMatchObject({
        statusCode: 409,
        code: 'CRAWL_ALREADY_ACTIVE',
        message: 'A crawl is already queued or running for this site',
        path: '/test-errors/conflict-domain',
      });

      const rateLimited = await request(app.getHttpServer())
        .get('/test-errors/rate-limited')
        .expect(429);
      expect(rateLimited.body).toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many login attempts, try again later',
        path: '/test-errors/rate-limited',
      });

      const badGateway = await request(app.getHttpServer())
        .get('/test-errors/bad-gateway')
        .expect(502);
      expect(badGateway.body).toMatchObject({
        statusCode: 502,
        code: 'CHANNEL_DELIVERY_FAILED',
        message: 'Webhook returned HTTP 500',
        path: '/test-errors/bad-gateway',
      });
    } finally {
      await app.close();
    }
  });

  it('normalizes array messages from manual BadRequestException into details', async () => {
    const app = await createTestApp();
    try {
      const res = await request(app.getHttpServer())
        .get('/test-errors/bad-request-array')
        .expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: ['first error', 'second error'],
        path: '/test-errors/bad-request-array',
      });
    } finally {
      await app.close();
    }
  });

  it('catches unexpected non-HTTP errors as sanitized 500 INTERNAL_ERROR without leaking details', async () => {
    const app = await createTestApp();
    try {
      const res = await request(app.getHttpServer())
        .get('/test-errors/unhandled')
        .expect(500);

      expect(res.body).toMatchObject({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        path: '/test-errors/unhandled',
      });
      expect(JSON.stringify(res.body)).not.toContain(
        'sensitive internal database password string',
      );
      expect(res.body).not.toHaveProperty('details');
    } finally {
      await app.close();
    }
  });
});
