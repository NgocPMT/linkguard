import { Injectable } from '@nestjs/common';
import type { SlackConfig } from '../../channels/channels.schemas.js';
import { postJsonWithTimeout } from './adapter-http.js';
import {
  type AlertPayload,
  type NotificationAdapter,
  type NotificationSendOptions,
  buildSampleTestPayload,
} from './notification-adapter.interface.js';

const MAX_LINKS = 10;

function formatSlackBrokenLinks(payload: AlertPayload): string {
  const links = payload.topBrokenLinks.slice(0, MAX_LINKS);
  if (links.length === 0) {
    return '_No broken link details provided._';
  }
  return links
    .map((link) => {
      const ref = link.referrers[0] ? ` (from ${link.referrers[0]})` : '';
      return `• <${link.url}|${link.url}> — ${link.errorReason}${ref}`;
    })
    .join('\n');
}

@Injectable()
export class SlackAdapter implements NotificationAdapter<'slack'> {
  readonly type = 'slack' as const;

  async send(
    config: SlackConfig,
    payload: AlertPayload,
    options: NotificationSendOptions = {},
  ): Promise<void> {
    const body = {
      text: `Broken links detected on ${payload.siteName} (${payload.brokenCount} broken)`,
      blocks: [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: `Broken Links: ${payload.siteName}`,
          },
        },
        {
          type: 'section',
          fields: [
            { type: 'mrkdwn', text: `*Site:*\n${payload.siteUrl}` },
            {
              type: 'mrkdwn',
              text: `*Broken:*\n${payload.brokenCount} / ${payload.totalUrls}`,
            },
            { type: 'mrkdwn', text: `*Healthy:*\n${payload.healthyCount}` },
            { type: 'mrkdwn', text: `*Warning:*\n${payload.warningCount}` },
          ],
        },
        { type: 'divider' },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Top Broken Links:*\n${formatSlackBrokenLinks(payload)}`,
          },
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
    config: SlackConfig,
    options: NotificationSendOptions = {},
  ): Promise<void> {
    await this.send(config, buildSampleTestPayload(), {
      ...options,
      event: 'channel.test',
    });
  }
}
