import { Module } from '@nestjs/common';
import {
  NOTIFICATION_ADAPTERS,
  NotificationAdapterRegistry,
} from './adapters/adapter-registry.js';
import { DiscordAdapter } from './adapters/discord.adapter.js';
import { SlackAdapter } from './adapters/slack.adapter.js';
import { TelegramAdapter } from './adapters/telegram.adapter.js';
import { WebhookAdapter } from './adapters/webhook.adapter.js';

@Module({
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
  ],
  exports: [NotificationAdapterRegistry],
})
export class NotificationsModule {}
