import { describe, expect, it } from 'vitest';
import {
  createChannelSchema,
  createSiteSchema,
  graphQuerySchema,
  listCrawlsQuerySchema,
  loginSchema,
} from '../index.js';

describe('loginSchema', () => {
  it('validates email and non-empty password', () => {
    expect(
      loginSchema.safeParse({ email: 'admin@example.com', password: 'secret' })
        .success,
    ).toBe(true);
    expect(loginSchema.safeParse({ email: 'bad', password: '' }).success).toBe(
      false,
    );
  });
});

describe('createSiteSchema', () => {
  it('applies documented defaults and accepts valid payloads', () => {
    const result = createSiteSchema.parse({
      name: 'Docs',
      startUrl: 'https://docs.example.com',
    });

    expect(result.fetcherType).toBe('http');
    expect(result.timezone).toBe('UTC');
    expect(result.maxDepth).toBe(3);
    expect(result.maxPages).toBe(200);
    expect(result.concurrency).toBe(5);
    expect(result.requestTimeoutMs).toBe(10000);
    expect(result.respectRobotsTxt).toBe(true);
    expect(result.retentionCount).toBe(10);
    expect(result.isActive).toBe(true);
    expect(result.channelIds).toEqual([]);
  });

  it('rejects non-http(s) startUrl and out-of-bounds limits', () => {
    expect(
      createSiteSchema.safeParse({
        name: 'Bad',
        startUrl: 'ftp://example.com',
      }).success,
    ).toBe(false);

    expect(
      createSiteSchema.safeParse({
        name: 'Too deep',
        startUrl: 'https://example.com',
        maxDepth: 11,
      }).success,
    ).toBe(false);
  });
});

describe('crawl query schemas', () => {
  it('provides defaults for listCrawlsQuerySchema and graphQuerySchema', () => {
    expect(listCrawlsQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(graphQuerySchema.parse({})).toEqual({ health: 'all', scope: 'all' });
  });
});

describe('createChannelSchema', () => {
  it('accepts valid discord, slack, telegram, and webhook configs', () => {
    expect(
      createChannelSchema.safeParse({
        name: 'Alerts Discord',
        type: 'discord',
        config: { webhookUrl: 'https://discord.com/api/webhooks/123/abc' },
      }).success,
    ).toBe(true);

    expect(
      createChannelSchema.safeParse({
        name: 'Alerts Slack',
        type: 'slack',
        config: { webhookUrl: 'https://hooks.slack.com/services/T00/B00/XXX' },
      }).success,
    ).toBe(true);

    expect(
      createChannelSchema.safeParse({
        name: 'Alerts Telegram',
        type: 'telegram',
        config: { botToken: '12345:ABC', chatId: '-10012345' },
      }).success,
    ).toBe(true);

    expect(
      createChannelSchema.safeParse({
        name: 'Generic Webhook',
        type: 'webhook',
        config: {
          url: 'https://hooks.example.com/linkguard',
          secret: 'my-secret',
        },
      }).success,
    ).toBe(true);
  });

  it('rejects mismatched provider webhook hosts', () => {
    expect(
      createChannelSchema.safeParse({
        name: 'Bad Discord',
        type: 'discord',
        config: { webhookUrl: 'https://evil.example.com/webhooks/123' },
      }).success,
    ).toBe(false);

    expect(
      createChannelSchema.safeParse({
        name: 'Bad Slack',
        type: 'slack',
        config: { webhookUrl: 'https://discord.com/api/webhooks/123' },
      }).success,
    ).toBe(false);
  });
});
