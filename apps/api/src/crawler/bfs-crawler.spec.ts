import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { BfsCrawler } from './bfs-crawler.js';
import type { FetchPageResult } from './crawler.types.js';
import type {
  CrawlEdgeEvent,
  CrawlNodeEvent,
  Fetcher,
  FetchRequest,
} from './fetcher.interface.js';
import { HttpFetcher } from './http-fetcher.js';

function makePageResult(
  url: string,
  overrides: Partial<FetchPageResult> = {},
): FetchPageResult {
  return {
    finalUrl: url,
    statusCode: 200,
    healthStatus: 'healthy',
    responseTimeMs: 5,
    errorReason: null,
    title: 'Page',
    links: [],
    ...overrides,
  };
}

describe('BfsCrawler', () => {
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

  async function startHtmlServer(
    routes: Record<string, { status: number; body?: string }>,
  ): Promise<string> {
    const server = createServer((req, res) => {
      const route = routes[req.url ?? '/'];
      if (!route) {
        res.statusCode = 404;
        res.end('Not Found');
        return;
      }
      res.statusCode = route.status;
      if (req.url === '/robots.txt') {
        res.setHeader('Content-Type', 'text/plain');
      } else {
        res.setHeader('Content-Type', 'text/html');
      }
      res.end(route.body ?? '');
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  }

  it('crawls A -> B -> C in strict BFS level order and enforces maxDepth and maxPages', async () => {
    const origin = await startHtmlServer({
      '/': { status: 200, body: '<a href="/b1">B1</a><a href="/b2">B2</a>' },
      '/b1': { status: 200, body: '<a href="/c1">C1</a>' },
      '/b2': { status: 200, body: '<a href="/c2">C2</a>' },
      '/c1': { status: 200, body: '<a href="/d1">D1</a>' },
      '/c2': { status: 200, body: 'Leaf' },
      '/d1': { status: 200, body: 'Too deep' },
    });

    const crawler = new BfsCrawler({
      fetcher: new HttpFetcher({ allowPrivateNetworks: true }),
    });

    const depthLimitedNodes: CrawlNodeEvent[] = [];
    const depthLimited = await crawler.crawl(
      {
        startUrl: `${origin}/`,
        maxDepth: 2,
        maxPages: 10,
        concurrency: 2,
        requestTimeoutMs: 5000,
        respectRobotsTxt: false,
      },
      {
        callbacks: {
          onNodeChecked: (node) => {
            depthLimitedNodes.push(node);
          },
        },
      },
    );

    expect(depthLimited).toEqual({
      status: 'completed',
      totalUrls: 5,
      healthyCount: 5,
      warningCount: 0,
      brokenCount: 0,
    });
    expect(depthLimitedNodes.map((n) => n.depth)).toEqual([0, 1, 1, 2, 2]);
    expect(depthLimitedNodes.some((n) => n.url.endsWith('/d1'))).toBe(false);

    const pageLimitedNodes: CrawlNodeEvent[] = [];
    const pageLimited = await crawler.crawl(
      {
        startUrl: `${origin}/`,
        maxDepth: 3,
        maxPages: 3,
        concurrency: 2,
        requestTimeoutMs: 5000,
        respectRobotsTxt: false,
      },
      {
        callbacks: {
          onNodeChecked: (node) => {
            pageLimitedNodes.push(node);
          },
        },
      },
    );

    expect(pageLimited.totalUrls).toBe(3);
    expect(pageLimitedNodes.map((n) => n.url)).toEqual([
      `${origin}/`,
      `${origin}/b1`,
      `${origin}/b2`,
    ]);
  });

  it('bounds simultaneous fetches to configured concurrency', async () => {
    let active = 0;
    let maxActive = 0;

    const fetcher: Fetcher = {
      async fetch(url: string) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;

        if (url === 'https://site.test/') {
          return makePageResult(url, {
            links: [1, 2, 3, 4, 5].map((i) => ({
              url: `https://site.test/p${i}`,
              anchorText: `P${i}`,
            })),
          });
        }
        return makePageResult(url);
      },
    };

    const crawler = new BfsCrawler({ fetcher });
    const result = await crawler.crawl({
      startUrl: 'https://site.test/',
      maxDepth: 1,
      maxPages: 10,
      concurrency: 2,
      requestTimeoutMs: 5000,
      respectRobotsTxt: false,
    });

    expect(result.totalUrls).toBe(6);
    expect(maxActive).toBe(2);
  });

  it('handles cycles A -> B -> A without infinite loops and emits cycle edges', async () => {
    const origin = await startHtmlServer({
      '/': { status: 200, body: '<a href="/b">Go B</a><a href="/">Self</a>' },
      '/b': { status: 200, body: '<a href="/">Back Home</a>' },
    });

    const crawler = new BfsCrawler({
      fetcher: new HttpFetcher({ allowPrivateNetworks: true }),
    });

    const edges: CrawlEdgeEvent[] = [];
    const result = await crawler.crawl(
      {
        startUrl: `${origin}/`,
        maxDepth: 5,
        maxPages: 10,
        concurrency: 2,
        requestTimeoutMs: 5000,
        respectRobotsTxt: false,
      },
      {
        callbacks: {
          onEdgeDiscovered: (edge) => {
            edges.push(edge);
          },
        },
      },
    );

    expect(result).toEqual({
      status: 'completed',
      totalUrls: 2,
      healthyCount: 2,
      warningCount: 0,
      brokenCount: 0,
    });
    expect(edges).toEqual(
      expect.arrayContaining([
        {
          sourceUrl: `${origin}/`,
          targetUrl: `${origin}/b`,
          anchorText: 'Go B',
        },
        {
          sourceUrl: `${origin}/`,
          targetUrl: `${origin}/`,
          anchorText: 'Self',
        },
        {
          sourceUrl: `${origin}/b`,
          targetUrl: `${origin}/`,
          anchorText: 'Back Home',
        },
      ]),
    );
  });

  it('checks external links once as leaves without crawling external child links', async () => {
    const internalOrigin = await startHtmlServer({
      '/': {
        status: 200,
        body: '<a href="/ext-broken-ref">Dead</a>',
      },
    });
    const externalOrigin = await startHtmlServer({
      '/ok': { status: 200, body: '<a href="/child">External Child</a>' },
      '/missing': { status: 404 },
    });

    const seenExternalRequests: string[] = [];
    const mockFetcher: Fetcher = {
      async fetch(url: string, request: FetchRequest) {
        if (!request.isInternal) {
          seenExternalRequests.push(url);
          if (url.endsWith('/missing')) {
            return makePageResult(url, {
              statusCode: 404,
              healthStatus: 'broken',
              errorReason: 'HTTP_404',
              title: null,
            });
          }
          return makePageResult(url, {
            title: null,
            links: [{ url: `${externalOrigin}/child`, anchorText: 'Child' }],
          });
        }
        return makePageResult(url, {
          links: [
            { url: `${externalOrigin}/ok`, anchorText: 'Ext OK' },
            { url: `${externalOrigin}/missing`, anchorText: 'Ext 404' },
          ],
        });
      },
    };

    const crawler = new BfsCrawler({ fetcher: mockFetcher });
    const nodes: CrawlNodeEvent[] = [];
    const edges: CrawlEdgeEvent[] = [];

    const result = await crawler.crawl(
      {
        startUrl: `${internalOrigin}/`,
        maxDepth: 3,
        maxPages: 1,
        concurrency: 2,
        requestTimeoutMs: 5000,
        respectRobotsTxt: false,
      },
      {
        callbacks: {
          onNodeChecked: (node) => {
            nodes.push(node);
          },
          onEdgeDiscovered: (edge) => {
            edges.push(edge);
          },
        },
      },
    );

    expect(result).toEqual({
      status: 'completed',
      totalUrls: 3,
      healthyCount: 2,
      warningCount: 0,
      brokenCount: 1,
    });
    expect(seenExternalRequests).toEqual([
      `${externalOrigin}/ok`,
      `${externalOrigin}/missing`,
    ]);
    expect(nodes.some((n) => n.url.endsWith('/child'))).toBe(false);
    expect(edges).toHaveLength(2);
  });

  it('skips disallowed internal URLs when respectRobotsTxt is true', async () => {
    const origin = await startHtmlServer({
      '/robots.txt': {
        status: 200,
        body: 'User-agent: *\nDisallow: /admin',
      },
      '/': {
        status: 200,
        body: '<a href="/public">Public</a><a href="/admin/panel">Admin</a>',
      },
      '/public': { status: 200, body: 'OK' },
      '/admin/panel': { status: 200, body: 'Secret' },
    });

    const crawler = new BfsCrawler({
      fetcher: new HttpFetcher({ allowPrivateNetworks: true }),
    });

    const respectedNodes: CrawlNodeEvent[] = [];
    await crawler.crawl(
      {
        startUrl: `${origin}/`,
        maxDepth: 2,
        maxPages: 10,
        concurrency: 2,
        requestTimeoutMs: 5000,
        respectRobotsTxt: true,
      },
      {
        callbacks: {
          onNodeChecked: (node) => {
            respectedNodes.push(node);
          },
        },
      },
    );
    expect(respectedNodes.map((n) => n.url)).toEqual([
      `${origin}/`,
      `${origin}/public`,
    ]);

    const ignoredNodes: CrawlNodeEvent[] = [];
    await crawler.crawl(
      {
        startUrl: `${origin}/`,
        maxDepth: 2,
        maxPages: 10,
        concurrency: 2,
        requestTimeoutMs: 5000,
        respectRobotsTxt: false,
      },
      {
        callbacks: {
          onNodeChecked: (node) => {
            ignoredNodes.push(node);
          },
        },
      },
    );
    expect(ignoredNodes.some((n) => n.url.endsWith('/admin/panel'))).toBe(true);
  });

  it('halts dispatch and returns cancelled when AbortSignal fires mid-crawl', async () => {
    const controller = new AbortController();
    const fetchedUrls: string[] = [];

    const fetcher: Fetcher = {
      async fetch(url: string, request: FetchRequest) {
        fetchedUrls.push(url);
        if (url === 'https://site.test/') {
          return makePageResult(url, {
            links: [
              { url: 'https://site.test/slow', anchorText: 'Slow' },
              { url: 'https://site.test/never', anchorText: 'Never' },
            ],
          });
        }
        await new Promise((resolve) => {
          request.signal?.addEventListener('abort', resolve, { once: true });
          setTimeout(resolve, 200);
        });
        return makePageResult(url, {
          statusCode: null,
          healthStatus: 'broken',
          errorReason: 'TIMEOUT',
        });
      },
    };

    const crawler = new BfsCrawler({ fetcher });
    const nodes: CrawlNodeEvent[] = [];
    const crawlPromise = crawler.crawl(
      {
        startUrl: 'https://site.test/',
        maxDepth: 2,
        maxPages: 10,
        concurrency: 1,
        requestTimeoutMs: 5000,
        respectRobotsTxt: false,
      },
      {
        signal: controller.signal,
        callbacks: {
          onNodeChecked: (node) => {
            nodes.push(node);
            if (node.url === 'https://site.test/') {
              setTimeout(() => controller.abort(), 15);
            }
          },
        },
      },
    );

    const result = await crawlPromise;
    expect(result).toEqual({
      status: 'cancelled',
      totalUrls: 1,
      healthyCount: 1,
      warningCount: 0,
      brokenCount: 0,
    });
    expect(nodes).toHaveLength(1);
    expect(fetchedUrls).not.toContain('https://site.test/never');
  });
});
