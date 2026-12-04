import type {
  ChannelType,
  DiscordConfig,
  SlackConfig,
  TelegramConfig,
  WebhookConfig,
} from '../../channels/channels.schemas.js';

export interface BrokenLinkSummary {
  url: string;
  errorReason: string;
  statusCode: number | null;
  referrers: string[];
}

export interface AlertPayload {
  siteName: string;
  siteUrl: string;
  crawlRunId: string;
  finishedAt: string;
  totalUrls: number;
  healthyCount: number;
  warningCount: number;
  brokenCount: number;
  topBrokenLinks: BrokenLinkSummary[];
  dashboardUrl: string;
}

export interface ChannelConfigByType {
  discord: DiscordConfig;
  slack: SlackConfig;
  telegram: TelegramConfig;
  webhook: WebhookConfig;
}

export type NotificationEventType = 'crawl.broken_links' | 'channel.test';

export interface NotificationSendOptions {
  timeoutMs?: number;
  event?: NotificationEventType;
  fetchFn?: typeof fetch;
}

export class ChannelDeliveryError extends Error {
  readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'ChannelDeliveryError';
    this.statusCode = statusCode;
  }
}

export interface NotificationAdapter<TType extends ChannelType = ChannelType> {
  readonly type: TType;

  send(
    config: ChannelConfigByType[TType],
    payload: AlertPayload,
    options?: NotificationSendOptions,
  ): Promise<void>;

  sendTest(
    config: ChannelConfigByType[TType],
    options?: NotificationSendOptions,
  ): Promise<void>;
}

/**
 * Builds a deterministic sample alert payload for channel test deliveries.
 */
export function buildSampleTestPayload(): AlertPayload {
  return {
    siteName: 'LinkGuard Test Site',
    siteUrl: 'https://example.com/',
    crawlRunId: '00000000-0000-4000-8000-000000000000',
    finishedAt: new Date().toISOString(),
    totalUrls: 42,
    healthyCount: 40,
    warningCount: 1,
    brokenCount: 1,
    topBrokenLinks: [
      {
        url: 'https://example.com/missing-page',
        errorReason: 'HTTP 404 Not Found',
        statusCode: 404,
        referrers: ['https://example.com/'],
      },
    ],
    dashboardUrl:
      'http://localhost:5173/crawls/00000000-0000-4000-8000-000000000000',
  };
}
