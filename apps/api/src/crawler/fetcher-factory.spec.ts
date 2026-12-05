import { describe, expect, it, vi } from 'vitest';
import { FetcherFactory } from './fetcher-factory.js';
import { HttpFetcher } from './http-fetcher.js';
import { PlaywrightFetcher } from './playwright-fetcher.js';

describe('FetcherFactory', () => {
  it('returns HttpFetcher for http mode even when Playwright is disabled', () => {
    const factory = new FetcherFactory({
      playwrightEnabled: false,
      allowPrivateNetworks: true,
    });

    const fetcher = factory.create('http');
    expect(fetcher).toBeInstanceOf(HttpFetcher);
  });

  it('throws when playwright mode is requested while Playwright is disabled', () => {
    const factory = new FetcherFactory({
      playwrightEnabled: false,
      allowPrivateNetworks: true,
    });

    expect(() => factory.create('playwright')).toThrow(
      'Playwright fetcher is disabled. Set PLAYWRIGHT_ENABLED=true or use fetcherType "http".',
    );
  });

  it('returns PlaywrightFetcher when Playwright is enabled', () => {
    const factory = new FetcherFactory({
      playwrightEnabled: true,
      allowPrivateNetworks: false,
      launchBrowser: vi.fn(),
    });

    const fetcher = factory.create('playwright');
    expect(fetcher).toBeInstanceOf(PlaywrightFetcher);
  });
});
