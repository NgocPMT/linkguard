import { describe, expect, it, vi } from 'vitest';
import type { FetchPageResult } from './crawler.types.js';
import type { Fetcher } from './fetcher.interface.js';
import {
  PlaywrightFetcher,
  type PlaywrightBrowserLike,
  type PlaywrightContextLike,
  type PlaywrightPageLike,
} from './playwright-fetcher.js';

function makeExternalFetcher(): Fetcher & {
  fetch: ReturnType<typeof vi.fn>;
} {
  return {
    fetch: vi.fn<Fetcher['fetch']>().mockResolvedValue({
      finalUrl: 'https://external.example/ok',
      statusCode: 200,
      healthStatus: 'healthy',
      responseTimeMs: 12,
      errorReason: null,
      title: null,
      links: [],
    } satisfies FetchPageResult),
  };
}

function makeMockBrowser(pageFactory: () => PlaywrightPageLike) {
  const closePage = vi.fn().mockResolvedValue(undefined);
  const closeContext = vi.fn().mockResolvedValue(undefined);
  const closeBrowser = vi.fn().mockResolvedValue(undefined);
  const context: PlaywrightContextLike = {
    newPage: vi.fn(async () => {
      const page = pageFactory();
      return {
        ...page,
        close: async () => {
          await page.close();
          await closePage();
        },
      };
    }),
    close: closeContext,
  };
  const newContext = vi.fn().mockResolvedValue(context);
  const browser: PlaywrightBrowserLike = {
    newContext,
    close: closeBrowser,
  };
  const launchBrowser = vi.fn().mockResolvedValue(browser);
  return {
    browser,
    context,
    launchBrowser,
    closePage,
    newContext,
    closeContext,
    closeBrowser,
  };
}

describe('PlaywrightFetcher', () => {
  it('delegates external URLs to HttpFetcher without launching Playwright', async () => {
    const externalFetcher = makeExternalFetcher();
    const { launchBrowser } = makeMockBrowser(() => ({
      goto: vi.fn(),
      title: vi.fn(),
      evaluate: vi.fn(),
      close: vi.fn(),
    }));

    const fetcher = new PlaywrightFetcher({
      allowPrivateNetworks: true,
      externalFetcher,
      launchBrowser,
    });

    const result = await fetcher.fetch('https://external.example/ok', {
      isInternal: false,
      timeoutMs: 5000,
    });

    expect(result.statusCode).toBe(200);
    expect(externalFetcher.fetch).toHaveBeenCalledWith(
      'https://external.example/ok',
      { isInternal: false, timeoutMs: 5000 },
    );
    expect(launchBrowser).not.toHaveBeenCalled();
  });

  it('renders internal SPA pages, extracts title and normalized links, and reuses browser context', async () => {
    const externalFetcher = makeExternalFetcher();
    const { launchBrowser, closePage, newContext, closeContext, closeBrowser } =
      makeMockBrowser(() => ({
        goto: vi.fn().mockResolvedValue({
          status: () => 200,
          url: () => 'https://app.example/dashboard',
        }),
        title: vi.fn().mockResolvedValue('  SPA   Dashboard  '),
        evaluate: vi.fn().mockResolvedValue({
          baseHref: null,
          links: [
            {
              href: '/projects?b=2&utm_source=nav&a=1#list',
              text: ' Projects ',
            },
            { href: '/projects?a=1&b=2', text: 'Duplicate' },
            { href: 'mailto:team@app.example', text: 'Mail' },
            { href: '#section', text: 'Jump' },
            { href: 'https://docs.external.dev/guide', text: '' },
          ],
        }),
        close: vi.fn().mockResolvedValue(undefined),
      }));

    const fetcher = new PlaywrightFetcher({
      allowPrivateNetworks: true,
      externalFetcher,
      launchBrowser,
    });

    const [first, second] = await Promise.all([
      fetcher.fetch('https://app.example/dashboard', {
        isInternal: true,
        timeoutMs: 8000,
      }),
      fetcher.fetch('https://app.example/dashboard', {
        isInternal: true,
        timeoutMs: 8000,
      }),
    ]);

    expect(first).toMatchObject({
      finalUrl: 'https://app.example/dashboard',
      statusCode: 200,
      healthStatus: 'healthy',
      errorReason: null,
      title: 'SPA Dashboard',
      links: [
        { url: 'https://app.example/projects?a=1&b=2', anchorText: 'Projects' },
        { url: 'https://docs.external.dev/guide', anchorText: null },
      ],
    });
    expect(second.statusCode).toBe(200);
    expect(launchBrowser).toHaveBeenCalledTimes(1);
    expect(newContext).toHaveBeenCalledWith({
      userAgent: 'LinkGuardBot/1.0',
    });
    expect(closePage).toHaveBeenCalledTimes(2);

    await fetcher.close();
    expect(closeContext).toHaveBeenCalledTimes(1);
    expect(closeBrowser).toHaveBeenCalledTimes(1);
  });

  it('classifies HTTP 404/429 and Playwright TimeoutError cleanly', async () => {
    const notFoundMock = makeMockBrowser(() => ({
      goto: vi.fn().mockResolvedValue({
        status: () => 404,
        url: () => 'https://app.example/missing',
      }),
      title: vi.fn().mockResolvedValue('Not Found'),
      evaluate: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    }));

    const notFoundFetcher = new PlaywrightFetcher({
      allowPrivateNetworks: true,
      launchBrowser: notFoundMock.launchBrowser,
    });
    const notFound = await notFoundFetcher.fetch(
      'https://app.example/missing',
      {
        isInternal: true,
        timeoutMs: 5000,
      },
    );
    expect(notFound).toMatchObject({
      statusCode: 404,
      healthStatus: 'broken',
      errorReason: 'HTTP_404',
      title: null,
      links: [],
    });

    const timeoutError = new Error('page.goto: Timeout 3000ms exceeded.');
    timeoutError.name = 'TimeoutError';
    const timeoutMock = makeMockBrowser(() => ({
      goto: vi.fn().mockRejectedValue(timeoutError),
      title: vi.fn(),
      evaluate: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    }));

    const timeoutFetcher = new PlaywrightFetcher({
      allowPrivateNetworks: true,
      launchBrowser: timeoutMock.launchBrowser,
    });
    const timedOut = await timeoutFetcher.fetch('https://app.example/slow', {
      isInternal: true,
      timeoutMs: 3000,
    });
    expect(timedOut).toMatchObject({
      statusCode: null,
      healthStatus: 'broken',
      errorReason: 'TIMEOUT',
      title: null,
      links: [],
    });
  });

  it('enforces SSRF checks before navigation and on redirected final URLs', async () => {
    const { launchBrowser } = makeMockBrowser(() => ({
      goto: vi.fn().mockResolvedValue({
        status: () => 200,
        url: () => 'http://127.0.0.1:8080/internal',
      }),
      title: vi.fn().mockResolvedValue('Internal'),
      evaluate: vi.fn().mockResolvedValue({ baseHref: null, links: [] }),
      close: vi.fn().mockResolvedValue(undefined),
    }));

    const dnsLookup = vi
      .fn()
      .mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

    const fetcher = new PlaywrightFetcher({
      allowPrivateNetworks: false,
      dnsLookup,
      launchBrowser,
    });

    const blockedInitial = await fetcher.fetch('http://localhost:3000/', {
      isInternal: true,
      timeoutMs: 5000,
    });
    expect(blockedInitial).toMatchObject({
      statusCode: null,
      healthStatus: 'broken',
      errorReason: 'SSRF_BLOCKED',
    });
    expect(launchBrowser).not.toHaveBeenCalled();

    const blockedRedirect = await fetcher.fetch('https://public.example/go', {
      isInternal: true,
      timeoutMs: 5000,
    });
    expect(blockedRedirect).toMatchObject({
      statusCode: null,
      healthStatus: 'broken',
      errorReason: 'SSRF_BLOCKED',
    });
  });
});
