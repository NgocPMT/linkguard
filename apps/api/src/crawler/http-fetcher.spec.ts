import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpFetcher } from './http-fetcher.js';

describe('HttpFetcher', () => {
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
    handler: (req: IncomingMessage, res: ServerResponse) => void,
  ): Promise<string> {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  }

  it('fetches internal HTML, extracts title, normalizes links, and ignores non-HTTP schemes', async () => {
    let seenUserAgent = '';
    const origin = await startServer((req, res) => {
      seenUserAgent = String(req.headers['user-agent'] ?? '');
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`
        <!doctype html>
        <html>
          <head><title>  Home   Page  </title></head>
          <body>
            <a href="/about?b=2&utm_source=x&a=1#team">  About   Us </a>
            <a href="/about?a=1&b=2">Duplicate About</a>
            <a href="mailto:hi@example.com">Email</a>
            <a href="tel:+123456">Call</a>
            <a href="#top">Top</a>
            <a href="https://external.example/docs"></a>
          </body>
        </html>
      `);
    });

    const fetcher = new HttpFetcher({ allowPrivateNetworks: true });
    const result = await fetcher.fetch(`${origin}/`, {
      isInternal: true,
      timeoutMs: 5000,
    });

    expect(seenUserAgent).toBe('LinkGuardBot/1.0');
    expect(result).toMatchObject({
      finalUrl: `${origin}/`,
      statusCode: 200,
      healthStatus: 'healthy',
      errorReason: null,
      title: 'Home Page',
      links: [
        { url: `${origin}/about?a=1&b=2`, anchorText: 'About Us' },
        { url: 'https://external.example/docs', anchorText: null },
      ],
    });
    expect(result.responseTimeMs).toBeGreaterThanOrEqual(0);
  });

  it('respects <base href> when resolving relative internal links', async () => {
    const origin = await startServer((_req, res) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html');
      res.end(`
        <html>
          <head><base href="${origin}/docs/v2/"><title>Docs</title></head>
          <body><a href="getting-started">Start</a></body>
        </html>
      `);
    });

    const fetcher = new HttpFetcher({ allowPrivateNetworks: true });
    const result = await fetcher.fetch(`${origin}/docs`, {
      isInternal: true,
      timeoutMs: 5000,
    });

    expect(result.links).toEqual([
      { url: `${origin}/docs/v2/getting-started`, anchorText: 'Start' },
    ]);
  });

  it('skips HTML parsing for non-HTML internal assets', async () => {
    const origin = await startServer((_req, res) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end('{"ok":true}');
    });

    const fetcher = new HttpFetcher({ allowPrivateNetworks: true });
    const result = await fetcher.fetch(`${origin}/data.json`, {
      isInternal: true,
      timeoutMs: 5000,
    });

    expect(result).toMatchObject({
      statusCode: 200,
      healthStatus: 'healthy',
      errorReason: null,
      title: null,
      links: [],
    });
  });

  it('marks 301 -> 200 internal redirects as warning HTTP_301 and extracts links from resolved HTML', async () => {
    const origin = await startServer((req, res) => {
      if (req.url === '/old') {
        res.statusCode = 301;
        res.setHeader('Location', '/new/guide');
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html');
      res.end('<title>New Guide</title><a href="next">Next Step</a>');
    });

    const fetcher = new HttpFetcher({ allowPrivateNetworks: true });
    const result = await fetcher.fetch(`${origin}/old`, {
      isInternal: true,
      timeoutMs: 5000,
    });

    expect(result).toMatchObject({
      finalUrl: `${origin}/new/guide`,
      statusCode: 301,
      healthStatus: 'warning',
      errorReason: 'HTTP_301',
      title: 'New Guide',
      links: [{ url: `${origin}/new/next`, anchorText: 'Next Step' }],
    });
  });

  it('marks broken redirect chains (301 -> 404) as broken HTTP_404', async () => {
    const origin = await startServer((req, res) => {
      if (req.url === '/old') {
        res.statusCode = 301;
        res.setHeader('Location', '/missing');
        res.end();
        return;
      }
      res.statusCode = 404;
      res.end('Not Found');
    });

    const fetcher = new HttpFetcher({ allowPrivateNetworks: true });
    const result = await fetcher.fetch(`${origin}/old`, {
      isInternal: true,
      timeoutMs: 5000,
    });

    expect(result).toMatchObject({
      finalUrl: `${origin}/missing`,
      statusCode: 404,
      healthStatus: 'broken',
      errorReason: 'HTTP_404',
      title: null,
      links: [],
    });
  });

  it('allows up to 5 redirects and returns REDIRECT_LOOP when exceeding 5 hops', async () => {
    const origin = await startServer((req, res) => {
      const match = /^\/hop-(\d+)$/.exec(req.url ?? '');
      if (match) {
        const hop = Number(match[1]);
        if (hop < 5) {
          res.statusCode = 302;
          res.setHeader('Location', `/hop-${hop + 1}`);
          res.end();
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html');
        res.end('<title>Hop 5</title>');
        return;
      }
      res.statusCode = 302;
      res.setHeader('Location', '/loop');
      res.end();
    });

    const fetcher = new HttpFetcher({ allowPrivateNetworks: true });

    const okChain = await fetcher.fetch(`${origin}/hop-0`, {
      isInternal: true,
      timeoutMs: 5000,
    });
    expect(okChain).toMatchObject({
      finalUrl: `${origin}/hop-5`,
      statusCode: 302,
      healthStatus: 'warning',
      errorReason: 'HTTP_302',
      title: 'Hop 5',
    });

    const loopResult = await fetcher.fetch(`${origin}/loop`, {
      isInternal: true,
      timeoutMs: 5000,
    });
    expect(loopResult).toMatchObject({
      statusCode: null,
      healthStatus: 'broken',
      errorReason: 'REDIRECT_LOOP',
      title: null,
      links: [],
    });
  });

  it('uses HEAD first for external URLs and retries with GET on 403/405/501 without extracting links', async () => {
    const methodsByPath = new Map<string, string[]>();
    const origin = await startServer((req, res) => {
      const path = req.url ?? '/';
      methodsByPath.set(path, [
        ...(methodsByPath.get(path) ?? []),
        req.method ?? '',
      ]);
      if (path === '/head-ok') {
        res.statusCode = 200;
        res.end();
        return;
      }
      if (req.method === 'HEAD') {
        res.statusCode = path === '/no-head-405' ? 405 : 501;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html');
      res.end('<title>External</title><a href="/child">Child</a>');
    });

    const fetcher = new HttpFetcher({ allowPrivateNetworks: true });

    const headOk = await fetcher.fetch(`${origin}/head-ok`, {
      isInternal: false,
      timeoutMs: 5000,
    });
    expect(headOk).toMatchObject({
      statusCode: 200,
      healthStatus: 'healthy',
      title: null,
      links: [],
    });
    expect(methodsByPath.get('/head-ok')).toEqual(['HEAD']);

    for (const path of ['/no-head-405', '/no-head-501']) {
      const fallback = await fetcher.fetch(`${origin}${path}`, {
        isInternal: false,
        timeoutMs: 5000,
      });
      expect(fallback).toMatchObject({
        statusCode: 200,
        healthStatus: 'healthy',
        title: null,
        links: [],
      });
      expect(methodsByPath.get(path)).toEqual(['HEAD', 'GET']);
    }
  });

  it('blocks private network targets and redirects when allowPrivateNetworks is false', async () => {
    const fetcher = new HttpFetcher({ allowPrivateNetworks: false });
    const result = await fetcher.fetch('http://127.0.0.1:9999/', {
      isInternal: true,
      timeoutMs: 5000,
    });

    expect(result).toMatchObject({
      statusCode: null,
      healthStatus: 'broken',
      errorReason: 'SSRF_BLOCKED',
      title: null,
      links: [],
    });
  });

  it('classifies timeouts, external 429/500, and connection refused errors', async () => {
    const origin = await startServer((req, res) => {
      if (req.url === '/slow') {
        setTimeout(() => {
          res.statusCode = 200;
          res.end('late');
        }, 250);
        return;
      }
      if (req.url === '/rate-limit') {
        res.statusCode = 429;
        res.end();
        return;
      }
      res.statusCode = 500;
      res.end();
    });

    const fetcher = new HttpFetcher({ allowPrivateNetworks: true });

    const timedOut = await fetcher.fetch(`${origin}/slow`, {
      isInternal: true,
      timeoutMs: 35,
    });
    expect(timedOut).toMatchObject({
      statusCode: null,
      healthStatus: 'broken',
      errorReason: 'TIMEOUT',
    });

    const rateLimited = await fetcher.fetch(`${origin}/rate-limit`, {
      isInternal: false,
      timeoutMs: 5000,
    });
    expect(rateLimited).toMatchObject({
      statusCode: 429,
      healthStatus: 'warning',
      errorReason: 'HTTP_429',
    });

    const serverErr = await fetcher.fetch(`${origin}/error`, {
      isInternal: false,
      timeoutMs: 5000,
    });
    expect(serverErr).toMatchObject({
      statusCode: 500,
      healthStatus: 'broken',
      errorReason: 'HTTP_500',
    });

    const unusedPort = Number(new URL(origin).port) + 1;
    const refused = await fetcher.fetch(`http://127.0.0.1:${unusedPort}/`, {
      isInternal: true,
      timeoutMs: 5000,
    });
    expect(refused).toMatchObject({
      statusCode: null,
      healthStatus: 'broken',
      errorReason: 'NETWORK_ERROR',
    });
  });
});
