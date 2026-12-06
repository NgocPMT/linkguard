import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { of } from 'rxjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HttpErrorFilter } from '../common/filters/http-error.filter.js';
import { AppValidationPipe } from '../common/pipes/app-validation.pipe.js';
import { CrawlsController } from './crawls.controller.js';
import type { CrawlRunResponse } from './crawls.schemas.js';
import { CrawlsService } from './crawls.service.js';

const SITE_ID = '11111111-1111-4111-8111-111111111111';
const RUN_ID = '22222222-2222-4222-8222-222222222222';

const SAMPLE_RUN: CrawlRunResponse = {
  id: RUN_ID,
  siteId: SITE_ID,
  trigger: 'manual',
  status: 'queued',
  bullJobId: `crawl-${RUN_ID}`,
  totalUrls: 0,
  healthyCount: 0,
  warningCount: 0,
  brokenCount: 0,
  graphPrunedAt: null,
  startedAt: null,
  finishedAt: null,
  errorMessage: null,
  createdAt: '2026-12-05T00:00:00.000Z',
};

describe('CrawlsController', () => {
  let app: NestExpressApplication;
  const triggerCrawl = vi.fn();
  const findBySiteId = vi.fn();
  const findById = vi.fn();
  const cancelCrawl = vi.fn();
  const getGraph = vi.fn();
  const streamCrawl = vi.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CrawlsController],
      providers: [
        {
          provide: CrawlsService,
          useValue: {
            triggerCrawl,
            findBySiteId,
            findById,
            cancelCrawl,
            getGraph,
            streamCrawl,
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

  afterAll(async () => {
    await app.close();
  });

  it('POST /api/sites/:id/crawls returns 202 and validates UUID param', async () => {
    triggerCrawl.mockResolvedValue(SAMPLE_RUN);

    const ok = await request(app.getHttpServer())
      .post(`/api/sites/${SITE_ID}/crawls`)
      .expect(202);
    expect(ok.body).toEqual(SAMPLE_RUN);
    expect(triggerCrawl).toHaveBeenCalledWith(SITE_ID);

    const invalid = await request(app.getHttpServer())
      .post('/api/sites/not-a-uuid/crawls')
      .expect(400);
    expect(invalid.body.code).toBe('VALIDATION_ERROR');
  });

  it('GET /api/sites/:id/crawls validates limit/cursor query and returns history', async () => {
    findBySiteId.mockResolvedValue({ items: [SAMPLE_RUN], nextCursor: null });

    const res = await request(app.getHttpServer())
      .get(`/api/sites/${SITE_ID}/crawls?limit=10&cursor=${RUN_ID}`)
      .expect(200);
    expect(res.body).toEqual({ items: [SAMPLE_RUN], nextCursor: null });
    expect(findBySiteId).toHaveBeenCalledWith(SITE_ID, {
      limit: 10,
      cursor: RUN_ID,
    });

    const invalid = await request(app.getHttpServer())
      .get(`/api/sites/${SITE_ID}/crawls?limit=99`)
      .expect(400);
    expect(invalid.body.code).toBe('VALIDATION_ERROR');
  });

  it('GET /api/crawls/:id and POST /api/crawls/:id/cancel return CrawlRunResponse', async () => {
    findById.mockResolvedValue(SAMPLE_RUN);
    cancelCrawl.mockResolvedValue({ ...SAMPLE_RUN, status: 'cancelled' });

    const detail = await request(app.getHttpServer())
      .get(`/api/crawls/${RUN_ID}`)
      .expect(200);
    expect(detail.body).toEqual(SAMPLE_RUN);

    const cancelled = await request(app.getHttpServer())
      .post(`/api/crawls/${RUN_ID}/cancel`)
      .expect(200);
    expect(cancelled.body.status).toBe('cancelled');
  });

  it('GET /api/crawls/:id/graph validates health/scope filters and returns graph', async () => {
    const sampleGraph = {
      crawlRunId: RUN_ID,
      pruned: false,
      nodes: [],
      edges: [],
    };
    getGraph.mockResolvedValue(sampleGraph);

    const res = await request(app.getHttpServer())
      .get(`/api/crawls/${RUN_ID}/graph?health=broken&scope=internal`)
      .expect(200);
    expect(res.body).toEqual(sampleGraph);
    expect(getGraph).toHaveBeenCalledWith(RUN_ID, {
      health: 'broken',
      scope: 'internal',
    });

    const invalid = await request(app.getHttpServer())
      .get(`/api/crawls/${RUN_ID}/graph?health=unknown`)
      .expect(400);
    expect(invalid.body.code).toBe('VALIDATION_ERROR');
  });

  it('GET /api/crawls/:id/stream returns SSE stream of crawl events', async () => {
    streamCrawl.mockResolvedValue(
      of(
        { type: 'snapshot', data: { run: SAMPLE_RUN, nodes: [], edges: [] } },
        { type: 'run:finished', data: { run: SAMPLE_RUN } },
      ),
    );

    const res = await request(app.getHttpServer())
      .get(`/api/crawls/${RUN_ID}/stream`)
      .expect(200);

    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.text).toContain('event: snapshot');
    expect(res.text).toContain('event: run:finished');
    expect(streamCrawl).toHaveBeenCalledWith(RUN_ID);
  });
});
