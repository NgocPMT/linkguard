import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { DiscordAdapter } from './discord.adapter.js';
import {
  type AlertPayload,
  ChannelDeliveryError,
} from './notification-adapter.interface.js';
import { SlackAdapter } from './slack.adapter.js';
import { TelegramAdapter } from './telegram.adapter.js';
import { WebhookAdapter } from './webhook.adapter.js';

function makePayload(brokenLinkCount = 2): AlertPayload {
  return {
    siteName: 'Docs & <Main>',
    siteUrl: 'https://docs.example.com/',
    crawlRunId: '01950000-0000-7000-8000-000000000001',
    finishedAt: '2026-12-04T12:00:00.000Z',
    totalUrls: 100,
    healthyCount: 85,
    warningCount: 3,
    brokenCount: brokenLinkCount,
    topBrokenLinks: Array.from({ length: brokenLinkCount }, (_, index) => ({
      url: `https://docs.example.com/broken-${index + 1}`,
      errorReason: index === 0 ? 'HTTP 404 <Not Found>' : 'HTTP 500',
      statusCode: index === 0 ? 404 : 500,
      referrers: ['https://docs.example.com/'],
    })),
    dashboardUrl:
      'https://guard.example.com/crawls/01950000-0000-7000-8000-000000000001',
  };
}

describe('Notification Adapters', () => {
  describe('DiscordAdapter', () => {
    it('formats a rich embed with red color, counts, and max 10 broken links', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 204 }));
      const adapter = new DiscordAdapter();

      await adapter.send(
        {
          webhookUrl:
            'https://discord.com/api/webhooks/123456/secret-webhook-token',
        },
        makePayload(12),
        { fetchFn: fetchMock, timeoutMs: 5000 },
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(url).toBe(
        'https://discord.com/api/webhooks/123456/secret-webhook-token',
      );

      const body = JSON.parse(init?.body as string) as {
        embeds: Array<{
          title: string;
          color: number;
          fields: Array<{ name: string; value: string }>;
        }>;
      };
      const embed = body.embeds[0];
      expect(embed?.color).toBe(0xef4444);
      expect(embed?.title).toContain('Docs & <Main>');
      const brokenField = embed?.fields.find((f) =>
        f.name.toLowerCase().includes('top broken'),
      );
      expect(brokenField?.value).toContain('broken-10');
      expect(brokenField?.value).not.toContain('broken-11');
    });

    it('sends a test alert via sendTest', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 204 }));
      const adapter = new DiscordAdapter();

      await adapter.sendTest(
        { webhookUrl: 'https://discord.com/api/webhooks/123456/test-token' },
        { fetchFn: fetchMock, timeoutMs: 5000 },
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('SlackAdapter', () => {
    it('formats Block Kit header, count fields, divider, and broken links', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('ok', { status: 200 }));
      const adapter = new SlackAdapter();

      await adapter.send(
        { webhookUrl: 'https://hooks.slack.com/services/T000/B000/XXXX' },
        makePayload(11),
        { fetchFn: fetchMock },
      );

      const [, init] = fetchMock.mock.calls[0] ?? [];
      const body = JSON.parse(init?.body as string) as {
        blocks: Array<{ type: string; text?: { text: string } }>;
      };
      expect(body.blocks[0]?.type).toBe('header');
      expect(body.blocks.some((b) => b.type === 'divider')).toBe(true);
      const listBlock = body.blocks.at(-1);
      expect(listBlock?.text?.text).toContain('broken-10');
      expect(listBlock?.text?.text).not.toContain('broken-11');
    });
  });

  describe('TelegramAdapter', () => {
    it('sends HTML-escaped summary to Bot API and redacts botToken on failure', async () => {
      const botToken = '987654:SECRET-TELEGRAM-TOKEN';
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true }), { status: 200 }),
        )
        .mockRejectedValueOnce(
          new Error(
            `connect failed for https://api.telegram.org/bot${botToken}/sendMessage`,
          ),
        );

      const adapter = new TelegramAdapter();
      await adapter.send({ botToken, chatId: '-10012345' }, makePayload(2), {
        fetchFn: fetchMock,
      });

      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(url).toBe(`https://api.telegram.org/bot${botToken}/sendMessage`);
      const body = JSON.parse(init?.body as string) as {
        chat_id: string;
        parse_mode: string;
        text: string;
      };
      expect(body.chat_id).toBe('-10012345');
      expect(body.parse_mode).toBe('HTML');
      expect(body.text).toContain('Docs &amp; &lt;Main&gt;');
      expect(body.text).toContain('HTTP 404 &lt;Not Found&gt;');

      await expect(
        adapter.send({ botToken, chatId: '-10012345' }, makePayload(1), {
          fetchFn: fetchMock,
        }),
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(ChannelDeliveryError);
        expect((err as Error).message).not.toContain(botToken);
        return true;
      });
    });
  });

  describe('WebhookAdapter', () => {
    it('posts AlertPayload with event header and HMAC-SHA256 signature when secret is set', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('accepted', { status: 202 }));
      const adapter = new WebhookAdapter();
      const payload = makePayload(2);

      await adapter.send(
        { url: 'https://hooks.example.com/ingest', secret: 'my-hmac-secret' },
        payload,
        { fetchFn: fetchMock },
      );

      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(url).toBe('https://hooks.example.com/ingest');
      const rawBody = init?.body as string;
      expect(JSON.parse(rawBody)).toEqual(payload);

      const expectedSig = createHmac('sha256', 'my-hmac-secret')
        .update(rawBody)
        .digest('hex');
      expect(init?.headers).toMatchObject({
        'X-LinkGuard-Event': 'crawl.broken_links',
        'X-LinkGuard-Signature-256': `sha256=${expectedSig}`,
      });
    });

    it('uses channel.test event on sendTest and omits signature when secret is absent', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('ok', { status: 200 }));
      const adapter = new WebhookAdapter();

      await adapter.sendTest(
        { url: 'https://hooks.example.com/plain' },
        { fetchFn: fetchMock, timeoutMs: 5000 },
      );

      const [, init] = fetchMock.mock.calls[0] ?? [];
      const headers = init?.headers as Record<string, string>;
      expect(headers['X-LinkGuard-Event']).toBe('channel.test');
      expect(headers['X-LinkGuard-Signature-256']).toBeUndefined();
    });
  });
});
