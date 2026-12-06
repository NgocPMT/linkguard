import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ChannelsRepository } from '../channels/channels.repository.js';
import { SecretCryptoService } from '../common/crypto/secret-crypto.js';
import { NotificationAdapterRegistry } from './adapters/adapter-registry.js';
import type { ChannelConfigByType } from './adapters/notification-adapter.interface.js';
import {
  NOTIFICATIONS_QUEUE_NAME,
  type NotificationJobPayload,
} from './notifications.constants.js';

@Processor(NOTIFICATIONS_QUEUE_NAME)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly channelsRepo: ChannelsRepository,
    private readonly secretCrypto: SecretCryptoService,
    private readonly adapterRegistry: NotificationAdapterRegistry,
  ) {
    super();
  }

  async process(job: Job<NotificationJobPayload>): Promise<void> {
    const channel = await this.channelsRepo.findById(job.data.channelId);
    if (!channel || !channel.isEnabled) {
      this.logger.log(
        `Skipping notification for channel ${job.data.channelId}: missing or disabled`,
      );
      return;
    }

    const decryptedConfig = this.secretCrypto.decryptJson<
      ChannelConfigByType[typeof channel.type]
    >(channel.encryptedConfig);
    const adapter = this.adapterRegistry.get(channel.type);

    await adapter.send(decryptedConfig, job.data.payload, {
      event: 'crawl.broken_links',
    });
  }
}
