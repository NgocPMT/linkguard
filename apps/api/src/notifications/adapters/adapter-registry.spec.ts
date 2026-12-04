import { afterEach, describe, expect, it, vi } from 'vitest';
import { postJsonWithTimeout } from './adapter-http.js';
import { NotificationAdapterRegistry } from './adapter-registry.js';
import {
  ChannelDeliveryError,
  type NotificationAdapter,
  buildSampleTestPayload,
} from './notification-adapter.interface.js';

describe('adapter-http & NotificationAdapterRegistry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('postJsonWithTimeout', () => {
    it('posts JSON payload with custom headers and succeeds on 2xx', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res = await postJsonWithTimeout(
        'https://hooks.example.com/notify',
        { hello: 'world' },
        {
          timeoutMs: 5000,
          headers: { 'X-LinkGuard-Event': 'channel.test' },
          fetchFn: fetchMock,
        },
      );

      expect(res.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(url).toBe('https://hooks.example.com/notify');
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe('{"hello":"world"}');
      expect(init?.headers).toMatchObject({
        'Content-Type': 'application/json',
        'X-LinkGuard-Event': 'channel.test',
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    });

    it('throws ChannelDeliveryError with truncated body on non-2xx response', async () => {
      const longError = 'E'.repeat(400);
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(longError, { status: 500 }));

      await expect(
        postJsonWithTimeout(
          'https://hooks.example.com/fail',
          { ok: false },
          { fetchFn: fetchMock },
        ),
      ).rejects.toThrow(ChannelDeliveryError);

      try {
        await postJsonWithTimeout(
          'https://hooks.example.com/fail',
          { ok: false },
          { fetchFn: fetchMock },
        );
      } catch (err) {
        expect(err).toBeInstanceOf(ChannelDeliveryError);
        const deliveryErr = err as ChannelDeliveryError;
        expect(deliveryErr.statusCode).toBe(500);
        expect(deliveryErr.message).toContain('HTTP 500');
        expect(deliveryErr.message.length).toBeLessThan(300);
      }
    });

    it('wraps timeouts and redacts secrets from network error messages', async () => {
      const secret = '123456:SUPER_SECRET_BOT_TOKEN';
      const timeoutErr = new DOMException(
        'The operation timed out',
        'TimeoutError',
      );
      const timeoutFetch = vi.fn<typeof fetch>().mockRejectedValue(timeoutErr);

      await expect(
        postJsonWithTimeout(
          `https://api.telegram.org/bot${secret}/sendMessage`,
          {},
          { timeoutMs: 5000, redactValues: [secret], fetchFn: timeoutFetch },
        ),
      ).rejects.toThrow('Notification delivery timed out after 5000ms');

      const netFetch = vi
        .fn<typeof fetch>()
        .mockRejectedValue(
          new Error(
            `request to https://api.telegram.org/bot${secret}/sendMessage failed`,
          ),
        );

      await expect(
        postJsonWithTimeout(
          `https://api.telegram.org/bot${secret}/sendMessage`,
          {},
          { redactValues: [secret], fetchFn: netFetch },
        ),
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(ChannelDeliveryError);
        const message = (err as Error).message;
        expect(message).not.toContain(secret);
        expect(message).toContain('[REDACTED]');
        return true;
      });
    });
  });

  describe('NotificationAdapterRegistry', () => {
    it('registers and retrieves adapters by channel type', () => {
      const discordAdapter = {
        type: 'discord',
        send: vi.fn(),
        sendTest: vi.fn(),
      } as unknown as NotificationAdapter<'discord'>;

      const registry = new NotificationAdapterRegistry([discordAdapter]);
      expect(registry.get('discord')).toBe(discordAdapter);
      expect(() => registry.get('slack')).toThrow(
        'No notification adapter registered for channel type "slack"',
      );
    });
  });

  describe('buildSampleTestPayload', () => {
    it('builds a valid sample AlertPayload capped within 10 broken links', () => {
      const payload = buildSampleTestPayload();
      expect(payload.siteName).toBeTruthy();
      expect(payload.brokenCount).toBeGreaterThan(0);
      expect(payload.topBrokenLinks.length).toBeGreaterThan(0);
      expect(payload.topBrokenLinks.length).toBeLessThanOrEqual(10);
    });
  });
});
