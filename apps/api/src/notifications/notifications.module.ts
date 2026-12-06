import { BullModule } from '@nestjs/bullmq';
import { forwardRef, Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module.js';
import {
  NOTIFICATION_ADAPTERS,
  NotificationAdapterRegistry,
} from './adapters/adapter-registry.js';
import { DiscordAdapter } from './adapters/discord.adapter.js';
import { SlackAdapter } from './adapters/slack.adapter.js';
import { TelegramAdapter } from './adapters/telegram.adapter.js';
import { WebhookAdapter } from './adapters/webhook.adapter.js';
import { NOTIFICATIONS_QUEUE_NAME } from './notifications.constants.js';
import { NotificationsProcessor } from './notifications.processor.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE_NAME }),
    forwardRef(() => ChannelsModule),
  ],
  providers: [
    DiscordAdapter,
    SlackAdapter,
    TelegramAdapter,
    WebhookAdapter,
    {
      provide: NOTIFICATION_ADAPTERS,
      useFactory: (
        discord: DiscordAdapter,
        slack: SlackAdapter,
        telegram: TelegramAdapter,
        webhook: WebhookAdapter,
      ) => [discord, slack, telegram, webhook],
      inject: [DiscordAdapter, SlackAdapter, TelegramAdapter, WebhookAdapter],
    },
    NotificationAdapterRegistry,
    NotificationsProcessor,
  ],
  exports: [NotificationAdapterRegistry, BullModule],
})
export class NotificationsModule {}
