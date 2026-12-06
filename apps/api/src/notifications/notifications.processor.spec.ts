import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import type {
  ChannelsRepository,
  NotificationChannelRecord,
} from '../channels/channels.repository.js';
import type { SecretCryptoService } from '../common/crypto/secret-crypto.js';
import type { NotificationAdapterRegistry } from './adapters/adapter-registry.js';
import {
  type AlertPayload,
  ChannelDeliveryError,
  type NotificationAdapter,
} from './adapters/notification-adapter.interface.js';
import type { NotificationJobPayload } from './notifications.constants.js';
import { NotificationsProcessor } from './notifications.processor.js';

const SAMPLE_PAYLOAD: AlertPayload = {
  siteName: 'Docs',
  siteUrl: 'https://docs.example.com/',
  crawlRunId: '22222222-2222-4222-8222-222222222222',
  finishedAt: '2026-12-06T00:00:00.000Z',
  totalUrls: 5,
  healthyCount: 4,
  warningCount: 0,
  brokenCount: 1,
  topBrokenLinks: [
    {
      url: 'https://docs.example.com/missing',
      errorReason: 'HTTP_404',
      statusCode: 404,
      referrers: ['https://docs.example.com/'],
    },
  ],
  dashboardUrl:
    'http://localhost:5173/crawls/22222222-2222-4222-8222-222222222222',
};

function makeChannel(
  overrides: Partial<NotificationChannelRecord> = {},
): NotificationChannelRecord {
  const now = new Date('2026-12-06T00:00:00.000Z');
  return {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Ops Webhook',
    type: 'webhook',
    encryptedConfig: 'iv:tag:cipher',
    isEnabled: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('NotificationsProcessor', () => {
  it('decrypts channel config and sends crawl.broken_links payload via matching adapter', async () => {
    const channel = makeChannel();
    const findById = vi.fn().mockResolvedValue(channel);
    const channelsRepo = { findById } as unknown as ChannelsRepository;

    const decryptJson = vi
      .fn()
      .mockReturnValue({ url: 'https://hooks.example.com/alert', secret: 's' });
    const cryptoService = { decryptJson } as unknown as SecretCryptoService;

    const send = vi.fn().mockResolvedValue(undefined);
    const adapter = {
      type: 'webhook',
      send,
    } as unknown as NotificationAdapter<'webhook'>;
    const getAdapter = vi.fn().mockReturnValue(adapter);
    const registry = {
      get: getAdapter,
    } as unknown as NotificationAdapterRegistry;

    const processor = new NotificationsProcessor(
      channelsRepo,
      cryptoService,
      registry,
    );

    await processor.process({
      data: { channelId: channel.id, payload: SAMPLE_PAYLOAD },
    } as Job<NotificationJobPayload>);

    expect(findById).toHaveBeenCalledWith(channel.id);
    expect(decryptJson).toHaveBeenCalledWith('iv:tag:cipher');
    expect(getAdapter).toHaveBeenCalledWith('webhook');
    expect(send).toHaveBeenCalledWith(
      { url: 'https://hooks.example.com/alert', secret: 's' },
      SAMPLE_PAYLOAD,
      { event: 'crawl.broken_links' },
    );
  });

  it('skips missing or disabled notification channels cleanly', async () => {
    const findById = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeChannel({ isEnabled: false }));
    const channelsRepo = { findById } as unknown as ChannelsRepository;
    const decryptJson = vi.fn();
    const cryptoService = { decryptJson } as unknown as SecretCryptoService;
    const send = vi.fn();
    const registry = {
      get: vi.fn().mockReturnValue({ send }),
    } as unknown as NotificationAdapterRegistry;

    const processor = new NotificationsProcessor(
      channelsRepo,
      cryptoService,
      registry,
    );

    await processor.process({
      data: { channelId: 'missing-id', payload: SAMPLE_PAYLOAD },
    } as Job<NotificationJobPayload>);
    await processor.process({
      data: {
        channelId: '33333333-3333-4333-8333-333333333333',
        payload: SAMPLE_PAYLOAD,
      },
    } as Job<NotificationJobPayload>);

    expect(decryptJson).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('propagates ChannelDeliveryError so BullMQ retries delivery', async () => {
    const channel = makeChannel();
    const channelsRepo = {
      findById: vi.fn().mockResolvedValue(channel),
    } as unknown as ChannelsRepository;
    const cryptoService = {
      decryptJson: vi
        .fn()
        .mockReturnValue({ url: 'https://hooks.example.com' }),
    } as unknown as SecretCryptoService;
    const registry = {
      get: vi.fn().mockReturnValue({
        send: vi
          .fn()
          .mockRejectedValue(new ChannelDeliveryError('HTTP 503', 503)),
      }),
    } as unknown as NotificationAdapterRegistry;

    const processor = new NotificationsProcessor(
      channelsRepo,
      cryptoService,
      registry,
    );

    await expect(
      processor.process({
        data: { channelId: channel.id, payload: SAMPLE_PAYLOAD },
      } as Job<NotificationJobPayload>),
    ).rejects.toThrow(ChannelDeliveryError);
  });
});
