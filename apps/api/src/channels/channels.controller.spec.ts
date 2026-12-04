import { BadGatewayException, NotFoundException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpErrorFilter } from '../common/filters/http-error.filter.js';
import { AppValidationPipe } from '../common/pipes/app-validation.pipe.js';
import { ChannelsController } from './channels.controller.js';
import type { MaskedChannelResponse } from './channels.schemas.js';
import { ChannelsService } from './channels.service.js';

function makeMaskedChannel(
  overrides: Partial<MaskedChannelResponse> = {},
): MaskedChannelResponse {
  return {
    id: '01950000-0000-7000-8000-000000000010',
    name: 'Ops Discord',
    type: 'discord',
    isEnabled: true,
    config: { webhookUrl: '****9876' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('ChannelsController', () => {
  let app: NestExpressApplication;
  let createMock: ReturnType<typeof vi.fn<ChannelsService['create']>>;
  let findAllMock: ReturnType<typeof vi.fn<ChannelsService['findAll']>>;
  let updateMock: ReturnType<typeof vi.fn<ChannelsService['update']>>;
  let deleteMock: ReturnType<typeof vi.fn<ChannelsService['delete']>>;
  let sendTestMock: ReturnType<typeof vi.fn<ChannelsService['sendTest']>>;

  beforeEach(async () => {
    createMock = vi.fn<ChannelsService['create']>();
    findAllMock = vi.fn<ChannelsService['findAll']>();
    updateMock = vi.fn<ChannelsService['update']>();
    deleteMock = vi.fn<ChannelsService['delete']>();
    sendTestMock = vi.fn<ChannelsService['sendTest']>();

    const moduleRef = await Test.createTestingModule({
      controllers: [ChannelsController],
      providers: [
        {
          provide: ChannelsService,
          useValue: {
            create: createMock,
            findAll: findAllMock,
            update: updateMock,
            delete: deleteMock,
            sendTest: sendTestMock,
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
    await app.close();
  });

  it('POST /api/channels validates discriminated union and returns 201', async () => {
    const channel = makeMaskedChannel();
    createMock.mockResolvedValue(channel);

    const res = await request(app.getHttpServer())
      .post('/api/channels')
      .send({
        name: 'Ops Discord',
        type: 'discord',
        config: {
          webhookUrl: 'https://discord.com/api/webhooks/123456/secret-9876',
        },
      });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(channel);

    const invalid = await request(app.getHttpServer())
      .post('/api/channels')
      .send({
        name: 'Bad Discord',
        type: 'discord',
        config: {
          webhookUrl: 'https://hooks.slack.com/services/T/B/X',
        },
      });

    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('VALIDATION_ERROR');
  });

  it('GET /api/channels returns masked channel items', async () => {
    const channel = makeMaskedChannel();
    findAllMock.mockResolvedValue({ items: [channel] });

    const res = await request(app.getHttpServer()).get('/api/channels');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [channel] });
  });

  it('PATCH /api/channels/:id validates UUID and updates channel', async () => {
    const updated = makeMaskedChannel({ name: 'Renamed' });
    updateMock.mockResolvedValue(updated);

    const badId = await request(app.getHttpServer())
      .patch('/api/channels/not-a-uuid')
      .send({ name: 'Renamed' });
    expect(badId.status).toBe(400);

    const res = await request(app.getHttpServer())
      .patch(`/api/channels/${updated.id}`)
      .send({ name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(updated);
  });

  it('DELETE /api/channels/:id returns 204 or 404', async () => {
    deleteMock.mockResolvedValue(undefined);

    const ok = await request(app.getHttpServer()).delete(
      '/api/channels/01950000-0000-7000-8000-000000000010',
    );
    expect(ok.status).toBe(204);

    deleteMock.mockRejectedValue(new NotFoundException('Channel not found'));
    const missing = await request(app.getHttpServer()).delete(
      '/api/channels/01950000-0000-7000-8000-000000000099',
    );
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('NOT_FOUND');
  });

  it('POST /api/channels/:id/test returns 200 latencyMs, 400 on bad UUID, and 502 CHANNEL_DELIVERY_FAILED', async () => {
    const channelId = '01950000-0000-7000-8000-000000000010';
    sendTestMock.mockResolvedValueOnce({ ok: true, latencyMs: 42 });

    const ok = await request(app.getHttpServer())
      .post(`/api/channels/${channelId}/test`)
      .expect(200);
    expect(ok.body).toEqual({ ok: true, latencyMs: 42 });

    await request(app.getHttpServer())
      .post('/api/channels/not-a-uuid/test')
      .expect(400);

    sendTestMock.mockRejectedValueOnce(
      new BadGatewayException({
        code: 'CHANNEL_DELIVERY_FAILED',
        message: 'Provider responded with HTTP 500',
      }),
    );
    const failed = await request(app.getHttpServer())
      .post(`/api/channels/${channelId}/test`)
      .expect(502);
    expect(failed.body.code).toBe('CHANNEL_DELIVERY_FAILED');
    expect(failed.body.message).toBe('Provider responded with HTTP 500');
  });
});
