import type { Fetcher } from './fetcher.interface.js';
import { HttpFetcher } from './http-fetcher.js';
import {
  PlaywrightFetcher,
  type PlaywrightBrowserLike,
} from './playwright-fetcher.js';
import type { DnsLookupFn } from './ssrf-guard.js';

export type FetcherType = 'http' | 'playwright';

export interface FetcherFactoryOptions {
  playwrightEnabled: boolean;
  allowPrivateNetworks?: boolean;
  userAgent?: string;
  dnsLookup?: DnsLookupFn;
  launchBrowser?: () => Promise<PlaywrightBrowserLike>;
}

/**
 * Instantiates either an HTTP fetcher or a Playwright SPA fetcher based on
 * site configuration and runtime feature flags.
 */
export class FetcherFactory {
  private readonly options: FetcherFactoryOptions;

  constructor(options: FetcherFactoryOptions) {
    this.options = options;
  }

  create(fetcherType: FetcherType): Fetcher {
    if (fetcherType === 'http') {
      return new HttpFetcher({
        allowPrivateNetworks: this.options.allowPrivateNetworks,
        userAgent: this.options.userAgent,
        dnsLookup: this.options.dnsLookup,
      });
    }

    if (!this.options.playwrightEnabled) {
      throw new Error(
        'Playwright fetcher is disabled. Set PLAYWRIGHT_ENABLED=true or use fetcherType "http".',
      );
    }

    return new PlaywrightFetcher({
      allowPrivateNetworks: this.options.allowPrivateNetworks,
      userAgent: this.options.userAgent,
      dnsLookup: this.options.dnsLookup,
      launchBrowser: this.options.launchBrowser,
    });
  }
}
