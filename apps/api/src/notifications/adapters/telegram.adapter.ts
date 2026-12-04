import { Injectable } from '@nestjs/common';
import type { TelegramConfig } from '../../channels/channels.schemas.js';
import { postJsonWithTimeout } from './adapter-http.js';
import {
  type AlertPayload,
  type NotificationAdapter,
  type NotificationSendOptions,
  buildSampleTestPayload,
} from './notification-adapter.interface.js';

const MAX_LINKS = 10;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatTelegramMessage(payload: AlertPayload): string {
  const header = `<b>Broken Links Detected: ${escapeHtml(payload.siteName)}</b>`;
  const stats = [
    `Site: ${escapeHtml(payload.siteUrl)}`,
    `Total: ${payload.totalUrls} | Healthy: ${payload.healthyCount} | Warning: ${payload.warningCount} | Broken: ${payload.brokenCount}`,
  ].join('\n');

  const links = payload.topBrokenLinks.slice(0, MAX_LINKS);
  const linkLines =
    links.length === 0
      ? 'No broken link details provided.'
      : links
          .map(
            (link) =>
              `• ${escapeHtml(link.url)} — ${escapeHtml(link.errorReason)}`,
          )
          .join('\n');

  return `${header}\n${stats}\n\n<b>Top Broken Links</b>\n${linkLines}`;
}

@Injectable()
export class TelegramAdapter implements NotificationAdapter<'telegram'> {
  readonly type = 'telegram' as const;

  async send(
    config: TelegramConfig,
    payload: AlertPayload,
    options: NotificationSendOptions = {},
  ): Promise<void> {
    const endpoint = `https://api.telegram.org/bot${config.botToken}/sendMessage`;
    const body = {
      chat_id: config.chatId,
      parse_mode: 'HTML',
      text: formatTelegramMessage(payload),
    };

    await postJsonWithTimeout(endpoint, body, {
      timeoutMs: options.timeoutMs,
      redactValues: [config.botToken],
      fetchFn: options.fetchFn,
    });
  }

  async sendTest(
    config: TelegramConfig,
    options: NotificationSendOptions = {},
  ): Promise<void> {
    await this.send(config, buildSampleTestPayload(), {
      ...options,
      event: 'channel.test',
    });
  }
}
