import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchRobotsTxt, parseRobotsTxt } from './robots-parser.js';

describe('parseRobotsTxt', () => {
  it('allows all URLs when robots.txt is empty or has empty Disallow', () => {
    const empty = parseRobotsTxt('');
    expect(empty.isAllowed('https://example.com/admin')).toBe(true);

    const open = parseRobotsTxt('User-agent: *\nDisallow:');
    expect(open.isAllowed('https://example.com/private/page')).toBe(true);
  });

  it('blocks disallowed paths and prefixes for wildcard user agent', () => {
    const rules = parseRobotsTxt(`
      # Global rules
      User-agent: *
      Disallow: /admin
      Disallow: /tmp/
    `);

    expect(rules.isAllowed('https://example.com/admin')).toBe(false);
    expect(rules.isAllowed('https://example.com/admin/users')).toBe(false);
    expect(rules.isAllowed('https://example.com/tmp/cache.json')).toBe(false);
    expect(rules.isAllowed('https://example.com/tmp')).toBe(true);
    expect(rules.isAllowed('https://example.com/public')).toBe(true);
  });

  it('prefers explicit LinkGuardBot rules over wildcard rules', () => {
    const rules = parseRobotsTxt(`
      User-agent: *
      Disallow: /

      User-agent: OtherBot
      User-agent: LinkGuardBot
      Allow: /docs
      Disallow: /secret
    `);

    expect(rules.isAllowed('https://example.com/docs/intro')).toBe(true);
    expect(rules.isAllowed('https://example.com/public')).toBe(true);
    expect(rules.isAllowed('https://example.com/secret/key')).toBe(false);

    const openSpecific = parseRobotsTxt(`
      User-agent: *
      Disallow: /

      User-agent: LinkGuardBot
      Disallow:
    `);
    expect(openSpecific.isAllowed('https://example.com/anything')).toBe(true);
  });

  it('applies longest-match specificity and Allow tie-breaking', () => {
    const rules = parseRobotsTxt(`
      User-agent: LinkGuardBot/1.0
      Disallow: /admin
      Allow: /admin/public
      Disallow: /exact
      Allow: /exact
    `);

    expect(rules.isAllowed('https://example.com/admin/users')).toBe(false);
    expect(rules.isAllowed('https://example.com/admin/public/status')).toBe(
      true,
    );
    expect(rules.isAllowed('https://example.com/exact')).toBe(true);
  });

  it('supports wildcard * and end-anchor $ patterns with query strings', () => {
    const rules = parseRobotsTxt(`
      User-agent: *
      Disallow: /*.pdf$
      Disallow: /search?*sort=
    `);

    expect(rules.isAllowed('https://example.com/files/report.pdf')).toBe(false);
    expect(
      rules.isAllowed('https://example.com/files/report.pdf?download=1'),
    ).toBe(true);
    expect(rules.isAllowed('https://example.com/search?q=link&sort=asc')).toBe(
      false,
    );
    expect(rules.isAllowed('https://example.com/search?q=link')).toBe(true);
  });
});

describe('fetchRobotsTxt', () => {
  const servers: Server[] = [];

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      ),
    );
  });

  async function startServer(
    handler: (
      reqUrl: string,
      headers: Record<string, string | string[] | undefined>,
    ) => {
      status: number;
      body?: string;
      delayMs?: number;
    },
  ): Promise<string> {
    const server = createServer((req, res) => {
      const result = handler(req.url ?? '/', req.headers);
      const send = () => {
        res.statusCode = result.status;
        res.end(result.body ?? '');
      };
      if (result.delayMs) {
        setTimeout(send, result.delayMs);
      } else {
        send();
      }
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  }

  it('fetches and parses /robots.txt with LinkGuardBot User-Agent', async () => {
    let seenUserAgent = '';
    const origin = await startServer((reqUrl, headers) => {
      if (reqUrl === '/robots.txt') {
        seenUserAgent = String(headers['user-agent'] ?? '');
        return { status: 200, body: 'User-agent: *\nDisallow: /private' };
      }
      return { status: 404 };
    });

    const rules = await fetchRobotsTxt(origin);
    expect(seenUserAgent).toBe('LinkGuardBot/1.0');
    expect(rules.isAllowed(`${origin}/private/data`)).toBe(false);
    expect(rules.isAllowed(`${origin}/about`)).toBe(true);
  });

  it('falls back to allow-all when robots.txt returns 404 or times out', async () => {
    const notFoundOrigin = await startServer(() => ({ status: 404 }));
    const notFoundRules = await fetchRobotsTxt(notFoundOrigin);
    expect(notFoundRules.isAllowed(`${notFoundOrigin}/admin`)).toBe(true);

    const slowOrigin = await startServer(() => ({
      status: 200,
      body: 'User-agent: *\nDisallow: /',
      delayMs: 250,
    }));
    const timedOutRules = await fetchRobotsTxt(slowOrigin, { timeoutMs: 30 });
    expect(timedOutRules.isAllowed(`${slowOrigin}/admin`)).toBe(true);
  });
});
