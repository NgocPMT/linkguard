import { normalizeUrl } from '@linkguard/shared';
import { chromium } from 'playwright';
import type { ExtractedLink, FetchPageResult } from './crawler.types.js';
import type { Fetcher, FetchRequest } from './fetcher.interface.js';
import { classifyFetchError, classifyHttpStatus } from './health-classifier.js';
import { HttpFetcher } from './http-fetcher.js';
import { assertSafeUrl, type DnsLookupFn } from './ssrf-guard.js';

const DEFAULT_USER_AGENT = 'LinkGuardBot/1.0';

const EXTRACT_DOM_SCRIPT = `(() => {
  const baseEl = document.querySelector('base[href]');
  const baseHref = baseEl ? baseEl.getAttribute('href') : null;
  const anchors = Array.from(document.querySelectorAll('a[href]'));
  const links = anchors.map((el) => ({
    href: el.getAttribute('href') ?? '',
    text: el.textContent ?? '',
  }));
  return { baseHref, links };
})()`;

export interface PlaywrightResponseLike {
  status(): number;
  url(): string;
}

export interface PlaywrightPageLike {
  goto(
    url: string,
    options?: { waitUntil?: 'networkidle'; timeout?: number },
  ): Promise<PlaywrightResponseLike | null>;
  title(): Promise<string>;
  evaluate<T>(script: string): Promise<T>;
  close(): Promise<void>;
}

export interface PlaywrightContextLike {
  newPage(): Promise<PlaywrightPageLike>;
  close(): Promise<void>;
}

export interface PlaywrightBrowserLike {
  newContext(options?: { userAgent?: string }): Promise<PlaywrightContextLike>;
  close(): Promise<void>;
}

export interface PlaywrightFetcherOptions {
  allowPrivateNetworks?: boolean;
  userAgent?: string;
  externalFetcher?: Fetcher;
  dnsLookup?: DnsLookupFn;
  launchBrowser?: () => Promise<PlaywrightBrowserLike>;
}

interface RenderedDomSnapshot {
  baseHref: string | null;
  links: Array<{ href: string; text: string }>;
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeExtractedLinks(
  rawLinks: RenderedDomSnapshot['links'],
  baseHref: string | null,
  pageUrl: string,
): ExtractedLink[] {
  let baseUrl = pageUrl;
  if (baseHref) {
    try {
      baseUrl = new URL(baseHref, pageUrl).toString();
    } catch {
      baseUrl = pageUrl;
    }
  }

  const linkMap = new Map<string, string | null>();
  for (const item of rawLinks) {
    const normalized = normalizeUrl(item.href, baseUrl);
    if (!normalized) {
      continue;
    }
    const cleanText = collapseWhitespace(item.text);
    const anchorText = cleanText.length > 0 ? cleanText : null;
    if (!linkMap.has(normalized)) {
      linkMap.set(normalized, anchorText);
    } else if (linkMap.get(normalized) === null && anchorText !== null) {
      linkMap.set(normalized, anchorText);
    }
  }

  const links: ExtractedLink[] = [];
  for (const [url, anchorText] of linkMap.entries()) {
    links.push({ url, anchorText });
  }
  return links;
}

/**
 * Renders internal SPA pages using headless Chromium while delegating external
 * link status checks to HttpFetcher.
 */
export class PlaywrightFetcher implements Fetcher {
  private readonly allowPrivateNetworks: boolean;
  private readonly userAgent: string;
  private readonly externalFetcher: Fetcher;
  private readonly dnsLookup?: DnsLookupFn;
  private readonly launchBrowser: () => Promise<PlaywrightBrowserLike>;

  private browser: PlaywrightBrowserLike | null = null;
  private context: PlaywrightContextLike | null = null;
  private initPromise: Promise<PlaywrightContextLike> | null = null;

  constructor(options: PlaywrightFetcherOptions = {}) {
    this.allowPrivateNetworks = options.allowPrivateNetworks ?? true;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.dnsLookup = options.dnsLookup;
    this.externalFetcher =
      options.externalFetcher ??
      new HttpFetcher({
        allowPrivateNetworks: this.allowPrivateNetworks,
        userAgent: this.userAgent,
        dnsLookup: this.dnsLookup,
      });
    this.launchBrowser =
      options.launchBrowser ?? (() => chromium.launch({ headless: true }));
  }

  private async getContext(): Promise<PlaywrightContextLike> {
    if (this.context) {
      return this.context;
    }
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const browser = await this.launchBrowser();
        this.browser = browser;
        const context = await browser.newContext({
          userAgent: this.userAgent,
        });
        this.context = context;
        return context;
      })();
    }
    return this.initPromise;
  }

  async fetch(url: string, request: FetchRequest): Promise<FetchPageResult> {
    if (!request.isInternal) {
      return this.externalFetcher.fetch(url, request);
    }

    const startedAt = performance.now();
    let finalUrl = url;

    try {
      if (request.signal?.aborted) {
        throw new DOMException('Crawl aborted', 'AbortError');
      }

      await assertSafeUrl(url, {
        allowPrivateNetworks: this.allowPrivateNetworks,
        dnsLookup: this.dnsLookup,
      });

      const context = await this.getContext();
      const page = await context.newPage();

      const onAbort = () => {
        void page.close().catch(() => undefined);
      };
      request.signal?.addEventListener('abort', onAbort, { once: true });

      try {
        const response = await page.goto(url, {
          waitUntil: 'networkidle',
          timeout: request.timeoutMs,
        });

        if (request.signal?.aborted) {
          throw new DOMException('Crawl aborted', 'AbortError');
        }

        if (!response) {
          throw new Error(`Navigation returned null response for ${url}`);
        }

        finalUrl = response.url() || url;
        await assertSafeUrl(finalUrl, {
          allowPrivateNetworks: this.allowPrivateNetworks,
          dnsLookup: this.dnsLookup,
        });

        const statusCode = response.status();
        const classification = classifyHttpStatus(statusCode);
        let title: string | null = null;
        let links: ExtractedLink[] = [];

        if (classification.healthStatus === 'healthy') {
          const rawTitle = collapseWhitespace(await page.title());
          title = rawTitle.length > 0 ? rawTitle : null;
          const snapshot =
            await page.evaluate<RenderedDomSnapshot>(EXTRACT_DOM_SCRIPT);
          links = normalizeExtractedLinks(
            snapshot.links,
            snapshot.baseHref,
            finalUrl,
          );
        }

        return {
          finalUrl,
          statusCode,
          healthStatus: classification.healthStatus,
          responseTimeMs: Math.max(
            0,
            Math.round(performance.now() - startedAt),
          ),
          errorReason: classification.errorReason,
          title,
          links,
        };
      } finally {
        request.signal?.removeEventListener('abort', onAbort);
        await page.close().catch(() => undefined);
      }
    } catch (error) {
      const classification = classifyFetchError(error);
      return {
        finalUrl,
        statusCode: null,
        healthStatus: classification.healthStatus,
        responseTimeMs: Math.max(0, Math.round(performance.now() - startedAt)),
        errorReason: classification.errorReason,
        title: null,
        links: [],
      };
    }
  }

  async close(): Promise<void> {
    if (this.initPromise) {
      await this.initPromise.catch(() => undefined);
      this.initPromise = null;
    }

    const context = this.context;
    const browser = this.browser;
    this.context = null;
    this.browser = null;

    if (context) {
      await context.close().catch(() => undefined);
    }
    if (browser) {
      await browser.close().catch(() => undefined);
    }
  }
}
