import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { WebhookConfig } from '../../channels/channels.schemas.js';
import { postJsonWithTimeout } from './adapter-http.js';
import {
  type AlertPayload,
  type NotificationAdapter,
  type NotificationSendOptions,
  buildSampleTestPayload,
} from './notification-adapter.interface.js';

@Injectable()
export class WebhookAdapter implements NotificationAdapter<'webhook'> {
  readonly type = 'webhook' as const;

  async send(
    config: WebhookConfig,
    payload: AlertPayload,
    options: NotificationSendOptions = {},
  ): Promise<void> {
    const rawBody = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'X-LinkGuard-Event': options.event ?? 'crawl.broken_links',
    };

    if (config.secret) {
      const signature = createHmac('sha256', config.secret)
        .update(rawBody)
        .digest('hex');
      headers['X-LinkGuard-Signature-256'] = `sha256=${signature}`;
    }

    await postJsonWithTimeout(config.url, rawBody, {
      timeoutMs: options.timeoutMs,
      headers,
      redactValues: config.secret ? [config.secret] : [],
      fetchFn: options.fetchFn,
    });
  }

  async sendTest(
    config: WebhookConfig,
    options: NotificationSendOptions = {},
  ): Promise<void> {
    await this.send(config, buildSampleTestPayload(), {
      ...options,
      event: 'channel.test',
    });
  }
}
