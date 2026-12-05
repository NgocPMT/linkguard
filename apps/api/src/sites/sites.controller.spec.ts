import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpErrorFilter } from '../common/filters/http-error.filter.js';
import { AppValidationPipe } from '../common/pipes/app-validation.pipe.js';
import { SitesController } from './sites.controller.js';
import type { SiteResponse } from './sites.schemas.js';
import { SitesService } from './sites.service.js';

function makeSiteResponse(overrides: Partial<SiteResponse> = {}): SiteResponse {
  return {
    id: '01950000-0000-7000-8000-000000000001',
    name: 'Docs Site',
    startUrl: 'https://docs.example.com/',
    fetcherType: 'http',
    cronExpression: null,
    timezone: 'UTC',
    maxDepth: 3,
    maxPages: 200,
    concurrency: 5,
    requestTimeoutMs: 10000,
    respectRobotsTxt: true,
    retentionCount: 10,
    isActive: true,
    latestRun: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('SitesController', () => {
  let app: NestExpressApplication;
  let createMock: ReturnType<typeof vi.fn<SitesService['create']>>;
  let findAllMock: ReturnType<typeof vi.fn<SitesService['findAll']>>;
  let findByIdMock: ReturnType<typeof vi.fn<SitesService['findById']>>;
  let updateMock: ReturnType<typeof vi.fn<SitesService['update']>>;
  let deleteMock: ReturnType<typeof vi.fn<SitesService['delete']>>;
  let replaceChannelsMock: ReturnType<
    typeof vi.fn<SitesService['replaceChannels']>
  >;

  beforeEach(async () => {
    createMock = vi.fn<SitesService['create']>();
    findAllMock = vi.fn<SitesService['findAll']>();
    findByIdMock = vi.fn<SitesService['findById']>();
    updateMock = vi.fn<SitesService['update']>();
    deleteMock = vi.fn<SitesService['delete']>();
    replaceChannelsMock = vi.fn<SitesService['replaceChannels']>();

    const moduleRef = await Test.createTestingModule({
      controllers: [SitesController],
      providers: [
        {
          provide: SitesService,
          useValue: {
            create: createMock,
            findAll: findAllMock,
            findById: findByIdMock,
            update: updateMock,
            delete: deleteMock,
            replaceChannels: replaceChannelsMock,
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new AppValidationPipe());
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  describe('POST /api/sites', () => {
    it('returns 201 with normalized site payload', async () => {
      const site = makeSiteResponse();
      createMock.mockResolvedValue(site);

      const res = await request(app.getHttpServer())
        .post('/api/sites')
        .send({
          name: '  Docs Site  ',
          startUrl: 'https://docs.example.com/?utm_source=test#top',
        })
        .expect(201);

      expect(res.body).toEqual(site);
      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Docs Site',
          startUrl: 'https://docs.example.com/?utm_source=test#top',
        }),
      );
    });

    it('returns 400 VALIDATION_ERROR on invalid URL, cron, timezone, or bounds', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/sites')
        .send({
          name: '',
          startUrl: 'ftp://bad.example.com',
          cronExpression: 'bad-cron',
          timezone: 'Invalid/Zone',
          maxDepth: 99,
        })
        .expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        path: '/api/sites',
      });
      expect(createMock).not.toHaveBeenCalled();
    });

    it('propagates 400 VALIDATION_ERROR when playwright is disabled', async () => {
      createMock.mockRejectedValue(
        new BadRequestException({
          code: 'VALIDATION_ERROR',
          message:
            'Playwright fetcher is disabled. Set PLAYWRIGHT_ENABLED=true or use fetcherType "http".',
        }),
      );

      const res = await request(app.getHttpServer())
        .post('/api/sites')
        .send({
          name: 'SPA',
          startUrl: 'https://spa.example.com',
          fetcherType: 'playwright',
        })
        .expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
      });
    });
  });

  describe('GET /api/sites', () => {
    it('returns 200 with wrapped items array', async () => {
      const site = makeSiteResponse();
      findAllMock.mockResolvedValue({ items: [site] });

      const res = await request(app.getHttpServer())
        .get('/api/sites')
        .expect(200);

      expect(res.body).toEqual({ items: [site] });
    });
  });

  describe('GET /api/sites/:id', () => {
    it('returns 200 for existing site', async () => {
      const site = makeSiteResponse();
      findByIdMock.mockResolvedValue(site);

      const res = await request(app.getHttpServer())
        .get(`/api/sites/${site.id}`)
        .expect(200);

      expect(res.body).toEqual(site);
    });

    it('returns 400 VALIDATION_ERROR on malformed UUID', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/sites/not-a-uuid')
        .expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
      });
      expect(findByIdMock).not.toHaveBeenCalled();
    });

    it('returns 404 NOT_FOUND when site does not exist', async () => {
      findByIdMock.mockRejectedValue(new NotFoundException('Site not found'));

      const res = await request(app.getHttpServer())
        .get('/api/sites/01950000-0000-7000-8000-000000000099')
        .expect(404);

      expect(res.body).toMatchObject({
        statusCode: 404,
        code: 'NOT_FOUND',
      });
    });
  });

  describe('PATCH /api/sites/:id', () => {
    it('returns 200 with updated site payload', async () => {
      const updated = makeSiteResponse({
        name: 'Updated Site',
        cronExpression: null,
      });
      updateMock.mockResolvedValue(updated);

      const res = await request(app.getHttpServer())
        .patch(`/api/sites/${updated.id}`)
        .send({ name: 'Updated Site', cronExpression: null })
        .expect(200);

      expect(res.body).toEqual(updated);
      expect(updateMock).toHaveBeenCalledWith(updated.id, {
        name: 'Updated Site',
        cronExpression: null,
      });
    });

    it('returns 400 VALIDATION_ERROR on invalid payload or UUID and 404 NOT_FOUND when missing', async () => {
      await request(app.getHttpServer())
        .patch('/api/sites/not-a-uuid')
        .send({ name: 'Renamed' })
        .expect(400);

      await request(app.getHttpServer())
        .patch('/api/sites/01950000-0000-7000-8000-000000000001')
        .send({ maxDepth: 999 })
        .expect(400);
      expect(updateMock).not.toHaveBeenCalled();

      updateMock.mockRejectedValue(new NotFoundException('Site not found'));
      const res = await request(app.getHttpServer())
        .patch('/api/sites/01950000-0000-7000-8000-000000000099')
        .send({ name: 'Renamed' })
        .expect(404);

      expect(res.body).toMatchObject({
        statusCode: 404,
        code: 'NOT_FOUND',
      });
    });
  });

  describe('DELETE /api/sites/:id', () => {
    it('returns 204 when deleted, 400 on malformed UUID, and 404 when missing', async () => {
      deleteMock.mockResolvedValueOnce(undefined);

      const delRes = await request(app.getHttpServer())
        .delete('/api/sites/01950000-0000-7000-8000-000000000001')
        .expect(204);
      expect(delRes.text).toBe('');

      await request(app.getHttpServer())
        .delete('/api/sites/not-a-uuid')
        .expect(400);

      deleteMock.mockRejectedValueOnce(new NotFoundException('Site not found'));
      const notFoundRes = await request(app.getHttpServer())
        .delete('/api/sites/01950000-0000-7000-8000-000000000099')
        .expect(404);
      expect(notFoundRes.body).toMatchObject({
        statusCode: 404,
        code: 'NOT_FOUND',
      });
    });
  });

  describe('PUT /api/sites/:id/channels', () => {
    it('replaces subscribed channels and validates site/channel UUIDs', async () => {
      const siteId = '01950000-0000-7000-8000-000000000001';
      const channelIds = ['01950000-0000-7000-8000-000000000101'];
      replaceChannelsMock.mockResolvedValueOnce({ siteId, channelIds });

      const res = await request(app.getHttpServer())
        .put(`/api/sites/${siteId}/channels`)
        .send({ channelIds })
        .expect(200);
      expect(res.body).toEqual({ siteId, channelIds });

      await request(app.getHttpServer())
        .put(`/api/sites/${siteId}/channels`)
        .send({ channelIds: ['not-a-uuid'] })
        .expect(400);
    });
  });
});
