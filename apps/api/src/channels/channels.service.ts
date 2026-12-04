import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  SecretCryptoService,
  maskSecret,
} from '../common/crypto/secret-crypto.js';
import { NotificationAdapterRegistry } from '../notifications/adapters/adapter-registry.js';
import { ChannelDeliveryError } from '../notifications/adapters/notification-adapter.interface.js';
import {
  ChannelsRepository,
  type NotificationChannelRecord,
  type UpdateNotificationChannelRecord,
} from './channels.repository.js';
import {
  CHANNEL_CONFIG_SCHEMAS,
  type ChannelConfig,
  type ChannelListResponse,
  type ChannelType,
  type CreateChannelInput,
  type DiscordConfig,
  type MaskedChannelConfig,
  type MaskedChannelResponse,
  type SlackConfig,
  type TelegramConfig,
  type TestChannelResponse,
  type UpdateChannelInput,
  type WebhookConfig,
} from './channels.schemas.js';

function maskConfig(
  type: ChannelType,
  config: ChannelConfig,
): MaskedChannelConfig {
  switch (type) {
    case 'discord':
    case 'slack': {
      const { webhookUrl } = config as DiscordConfig | SlackConfig;
      return { webhookUrl: maskSecret(webhookUrl) };
    }
    case 'telegram': {
      const { botToken, chatId } = config as TelegramConfig;
      return {
        botToken: maskSecret(botToken),
        chatId,
      };
    }
    case 'webhook': {
      const { url, secret } = config as WebhookConfig;
      return {
        url,
        secret: secret ? maskSecret(secret) : null,
      };
    }
  }
}

@Injectable()
export class ChannelsService {
  constructor(
    private readonly channelsRepository: ChannelsRepository,
    private readonly secretCrypto: SecretCryptoService,
    private readonly adapterRegistry: NotificationAdapterRegistry,
  ) {}

  private toMaskedResponse(
    record: NotificationChannelRecord,
  ): MaskedChannelResponse {
    const decrypted = this.secretCrypto.decryptJson<ChannelConfig>(
      record.encryptedConfig,
    );
    return {
      id: record.id,
      name: record.name,
      type: record.type,
      isEnabled: record.isEnabled,
      config: maskConfig(record.type, decrypted),
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  async create(input: CreateChannelInput): Promise<MaskedChannelResponse> {
    const encryptedConfig = this.secretCrypto.encryptJson(input.config);
    const created = await this.channelsRepository.create({
      name: input.name.trim(),
      type: input.type,
      isEnabled: input.isEnabled,
      encryptedConfig,
    });
    return this.toMaskedResponse(created);
  }

  async findAll(): Promise<ChannelListResponse> {
    const records = await this.channelsRepository.findAll();
    return {
      items: records.map((record) => this.toMaskedResponse(record)),
    };
  }

  async update(
    id: string,
    input: UpdateChannelInput,
  ): Promise<MaskedChannelResponse> {
    const existing = await this.channelsRepository.findById(id);
    if (!existing) {
      throw new NotFoundException(`Notification channel ${id} not found`);
    }

    const patch: UpdateNotificationChannelRecord = {};
    if (input.name !== undefined) {
      patch.name = input.name.trim();
    }
    if (input.isEnabled !== undefined) {
      patch.isEnabled = input.isEnabled;
    }
    if (input.config !== undefined) {
      const parsedConfig = CHANNEL_CONFIG_SCHEMAS[existing.type].safeParse(
        input.config,
      );
      if (!parsedConfig.success) {
        throw new BadRequestException(
          parsedConfig.error.issues[0]?.message ??
            `Invalid config for channel type "${existing.type}"`,
        );
      }
      patch.encryptedConfig = this.secretCrypto.encryptJson(parsedConfig.data);
    }

    const updated = await this.channelsRepository.update(id, patch);
    if (!updated) {
      throw new NotFoundException(`Notification channel ${id} not found`);
    }
    return this.toMaskedResponse(updated);
  }

  async delete(id: string): Promise<void> {
    const deleted = await this.channelsRepository.delete(id);
    if (!deleted) {
      throw new NotFoundException(`Notification channel ${id} not found`);
    }
  }

  async sendTest(id: string): Promise<TestChannelResponse> {
    const channel = await this.channelsRepository.findById(id);
    if (!channel) {
      throw new NotFoundException(`Notification channel ${id} not found`);
    }

    const config = this.secretCrypto.decryptJson<ChannelConfig>(
      channel.encryptedConfig,
    );
    const adapter = this.adapterRegistry.get(channel.type);
    const startedAt = performance.now();

    try {
      await adapter.sendTest(config as never, { timeoutMs: 5000 });
    } catch (error) {
      const message =
        error instanceof ChannelDeliveryError
          ? error.message
          : 'Notification test delivery failed';
      throw new BadGatewayException({
        code: 'CHANNEL_DELIVERY_FAILED',
        message,
      });
    }

    return {
      ok: true,
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  }
}
