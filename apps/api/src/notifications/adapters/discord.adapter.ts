import { Injectable } from '@nestjs/common';
import type { DiscordConfig } from '../../channels/channels.schemas.js';
import { postJsonWithTimeout } from './adapter-http.js';
import {
  type AlertPayload,
  type NotificationAdapter,
  type NotificationSendOptions,
  buildSampleTestPayload,
} from './notification-adapter.interface.js';

const DISCORD_RED = 0xef4444;
const MAX_LINKS = 10;

function formatBrokenLinks(payload: AlertPayload): string {
  const links = payload.topBrokenLinks.slice(0, MAX_LINKS);
  if (links.length === 0) {
    return 'No broken link details provided.';
  }
  return links
    .map((link) => {
      const ref = link.referrers[0] ? ` (from ${link.referrers[0]})` : '';
      return `• ${link.url} — ${link.errorReason}${ref}`;
    })
    .join('\n')
    .slice(0, 1024);
}

@Injectable()
export class DiscordAdapter implements NotificationAdapter<'discord'> {
  readonly type = 'discord' as const;

  async send(
    config: DiscordConfig,
    payload: AlertPayload,
    options: NotificationSendOptions = {},
  ): Promise<void> {
    const body = {
      embeds: [
        {
          title: `Broken Links Detected: ${payload.siteName}`,
          url: payload.dashboardUrl,
          color: DISCORD_RED,
          fields: [
            { name: 'Site', value: payload.siteUrl, inline: false },
            { name: 'Total', value: String(payload.totalUrls), inline: true },
            {
              name: 'Healthy',
              value: String(payload.healthyCount),
              inline: true,
            },
            {
              name: 'Warning',
              value: String(payload.warningCount),
              inline: true,
            },
            {
              name: 'Broken',
              value: String(payload.brokenCount),
              inline: true,
            },
            {
              name: 'Top Broken Links',
              value: formatBrokenLinks(payload),
              inline: false,
            },
          ],
          timestamp: payload.finishedAt,
        },
      ],
    };

    await postJsonWithTimeout(config.webhookUrl, body, {
      timeoutMs: options.timeoutMs,
      redactValues: [config.webhookUrl],
      fetchFn: options.fetchFn,
    });
  }

  async sendTest(
    config: DiscordConfig,
    options: NotificationSendOptions = {},
  ): Promise<void> {
    await this.send(config, buildSampleTestPayload(), {
      ...options,
      event: 'channel.test',
    });
  }
}
