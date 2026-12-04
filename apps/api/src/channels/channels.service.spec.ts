import { randomBytes } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { SecretCryptoService } from '../common/crypto/secret-crypto.js';
import type { EnvConfig } from '../config/env.js';
import type { NotificationAdapterRegistry } from '../notifications/adapters/adapter-registry.js';
import { ChannelDeliveryError } from '../notifications/adapters/notification-adapter.interface.js';
import type {
  ChannelsRepository,
  NotificationChannelRecord,
} from './channels.repository.js';
import { ChannelsService } from './channels.service.js';

const TEST_HEX_KEY = randomBytes(32).toString('hex');

function makeRecord(
  overrides: Partial<NotificationChannelRecord> = {},
): NotificationChannelRecord {
  const crypto = new SecretCryptoService({
    ENCRYPTION_KEY: TEST_HEX_KEY,
  } as EnvConfig);
  return {
    id: '01950000-0000-7000-8000-000000000010',
    name: 'Ops Discord',
    type: 'discord',
    encryptedConfig: crypto.encryptJson({
      webhookUrl: 'https://discord.com/api/webhooks/123456/secret-token-9876',
    }),
    isEnabled: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function createServiceHarness() {
  const crypto = new SecretCryptoService({
    ENCRYPTION_KEY: TEST_HEX_KEY,
  } as EnvConfig);
  const create = vi.fn<ChannelsRepository['create']>();
  const findAll = vi.fn<ChannelsRepository['findAll']>();
  const findById = vi.fn<ChannelsRepository['findById']>();
  const update = vi.fn<ChannelsRepository['update']>();
  const del = vi.fn<ChannelsRepository['delete']>();

  const repo = {
    create,
    findAll,
    findById,
    update,
    delete: del,
  } as unknown as ChannelsRepository;

  const sendTest = vi.fn();
  const adapterRegistry = {
    get: vi.fn().mockReturnValue({ sendTest }),
  } as unknown as NotificationAdapterRegistry;

  const service = new ChannelsService(repo, crypto, adapterRegistry);
  return {
    service,
    crypto,
    mocks: { create, findAll, findById, update, del, sendTest },
  };
}

describe('ChannelsService', () => {
  it('encrypts config on create and returns masked secrets', async () => {
    const { service, crypto, mocks } = createServiceHarness();
    mocks.create.mockImplementation(async (input) =>
      makeRecord({
        name: input.name,
        type: input.type,
        encryptedConfig: input.encryptedConfig,
        isEnabled: input.isEnabled ?? true,
      }),
    );

    const result = await service.create({
      name: '  Ops Telegram  ',
      type: 'telegram',
      isEnabled: true,
      config: { botToken: '123456:SECRET_TOKEN', chatId: '-100123' },
    });

    const repoInput = mocks.create.mock.calls[0]?.[0];
    expect(repoInput?.name).toBe('Ops Telegram');
    expect(repoInput?.encryptedConfig).not.toContain('SECRET_TOKEN');
    expect(crypto.decryptJson(repoInput?.encryptedConfig ?? '')).toEqual({
      botToken: '123456:SECRET_TOKEN',
      chatId: '-100123',
    });

    expect(result.config).toEqual({
      botToken: '****OKEN',
      chatId: '-100123',
    });
  });

  it('masks webhook secret when present and returns null when absent', async () => {
    const { service, crypto, mocks } = createServiceHarness();
    mocks.findAll.mockResolvedValue([
      makeRecord({
        id: '01950000-0000-7000-8000-000000000011',
        type: 'webhook',
        encryptedConfig: crypto.encryptJson({
          url: 'https://hooks.example.com/alerts',
          secret: 'hmac-secret-9999',
        }),
      }),
      makeRecord({
        id: '01950000-0000-7000-8000-000000000012',
        type: 'webhook',
        encryptedConfig: crypto.encryptJson({
          url: 'https://hooks.example.com/plain',
        }),
      }),
    ]);

    const result = await service.findAll();
    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.config).toEqual({
      url: 'https://hooks.example.com/alerts',
      secret: '****9999',
    });
    expect(result.items[1]?.config).toEqual({
      url: 'https://hooks.example.com/plain',
      secret: null,
    });
  });

  it('updates metadata without overwriting encryptedConfig when config is omitted', async () => {
    const { service, mocks } = createServiceHarness();
    const existing = makeRecord();
    mocks.findById.mockResolvedValue(existing);
    mocks.update.mockResolvedValue({
      ...existing,
      name: 'Renamed Discord',
      isEnabled: false,
    });

    const result = await service.update(existing.id, {
      name: '  Renamed Discord  ',
      isEnabled: false,
    });

    expect(mocks.update).toHaveBeenCalledWith(existing.id, {
      name: 'Renamed Discord',
      isEnabled: false,
    });
    expect(result.name).toBe('Renamed Discord');
    expect(result.isEnabled).toBe(false);
    expect(result.config).toEqual({ webhookUrl: '****9876' });
  });

  it('rejects mismatched config shape for channel type on update', async () => {
    const { service, mocks } = createServiceHarness();
    mocks.findById.mockResolvedValue(makeRecord({ type: 'discord' }));

    await expect(
      service.update('01950000-0000-7000-8000-000000000010', {
        config: { webhookUrl: 'https://hooks.slack.com/services/T/B/X' },
      }),
    ).rejects.toThrow(BadRequestException);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('throws NotFoundException on update or delete of missing channel', async () => {
    const { service, mocks } = createServiceHarness();
    mocks.findById.mockResolvedValue(null);
    mocks.del.mockResolvedValue(false);

    await expect(
      service.update('01950000-0000-7000-8000-000000000099', { name: 'X' }),
    ).rejects.toThrow(NotFoundException);

    await expect(
      service.delete('01950000-0000-7000-8000-000000000099'),
    ).rejects.toThrow(NotFoundException);
  });

  it('sendTest decrypts config, invokes adapter with 5000ms timeout (even when disabled), and maps failures to 502', async () => {
    const { service, mocks } = createServiceHarness();
    const disabledChannel = makeRecord({ isEnabled: false });
    mocks.findById.mockResolvedValueOnce(disabledChannel);
    mocks.sendTest.mockResolvedValueOnce(undefined);

    const res = await service.sendTest(disabledChannel.id);
    expect(res.ok).toBe(true);
    expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    expect(mocks.sendTest).toHaveBeenCalledWith(
      {
        webhookUrl: 'https://discord.com/api/webhooks/123456/secret-token-9876',
      },
      { timeoutMs: 5000 },
    );

    mocks.findById.mockResolvedValueOnce(null);
    await expect(
      service.sendTest('01950000-0000-7000-8000-000000000099'),
    ).rejects.toThrow(NotFoundException);

    mocks.findById.mockResolvedValueOnce(disabledChannel);
    mocks.sendTest.mockRejectedValueOnce(
      new ChannelDeliveryError('Provider responded with HTTP 500', 500),
    );
    await expect(service.sendTest(disabledChannel.id)).rejects.toThrow(
      BadGatewayException,
    );
  });
});
