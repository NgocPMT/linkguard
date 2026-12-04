import { normalizeUrl } from '@linkguard/shared';
import * as cheerio from 'cheerio';
import {
  type ExtractedLink,
  type FetchPageResult,
  RedirectLoopError,
} from './crawler.types.js';
import type { Fetcher, FetchRequest } from './fetcher.interface.js';
import { classifyFetchError, classifyHttpStatus } from './health-classifier.js';
import { assertSafeUrl, type DnsLookupFn } from './ssrf-guard.js';

const DEFAULT_USER_AGENT = 'LinkGuardBot/1.0';
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_MAX_HTML_BYTES = 5 * 1024 * 1024;
const HEAD_FALLBACK_STATUSES = new Set([403, 405, 501]);

export interface HttpFetcherOptions {
  allowPrivateNetworks?: boolean;
  maxRedirects?: number;
  maxHtmlBytes?: number;
  userAgent?: string;
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
}

export type HttpFetchRequest = FetchRequest;

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function isHtmlContentType(contentType: string | null): boolean {
  if (!contentType) {
    return false;
  }
  const normalized = contentType.toLowerCase();
  return (
    normalized.includes('text/html') ||
    normalized.includes('application/xhtml+xml')
  );
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let totalBytes = 0;
  let result = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      const remaining = maxBytes - totalBytes;
      if (remaining <= 0) {
        await reader.cancel();
        break;
      }

      if (value.byteLength > remaining) {
        result += decoder.decode(value.subarray(0, remaining), {
          stream: true,
        });
        await reader.cancel();
        break;
      }

      totalBytes += value.byteLength;
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }

  result += decoder.decode();
  return result;
}

function resolveDocumentBaseUrl(
  $: cheerio.CheerioAPI,
  pageUrl: string,
): string {
  const baseHref = $('base[href]').first().attr('href')?.trim();
  if (!baseHref) {
    return pageUrl;
  }
  try {
    return new URL(baseHref, pageUrl).toString();
  } catch {
    return pageUrl;
  }
}

function extractHtmlMetadata(
  html: string,
  pageUrl: string,
): { title: string | null; links: ExtractedLink[] } {
  const $ = cheerio.load(html);
  const rawTitle = collapseWhitespace($('title').first().text());
  const title = rawTitle.length > 0 ? rawTitle : null;
  const baseUrl = resolveDocumentBaseUrl($, pageUrl);

  const linkMap = new Map<string, string | null>();
  $('a[href]').each((_index, element) => {
    const rawHref = $(element).attr('href');
    if (!rawHref) {
      return;
    }

    const normalized = normalizeUrl(rawHref, baseUrl);
    if (!normalized) {
      return;
    }

    const rawAnchor = collapseWhitespace($(element).text());
    const anchorText = rawAnchor.length > 0 ? rawAnchor : null;

    if (!linkMap.has(normalized)) {
      linkMap.set(normalized, anchorText);
    } else if (linkMap.get(normalized) === null && anchorText !== null) {
      linkMap.set(normalized, anchorText);
    }
  });

  const links: ExtractedLink[] = [];
  for (const [url, anchorText] of linkMap.entries()) {
    links.push({ url, anchorText });
  }

  return { title, links };
}

/**
 * Fetches internal and external URLs over HTTP(S), inspecting redirect hops
 * manually, guarding against SSRF targets, and extracting links from internal HTML.
 */
export class HttpFetcher implements Fetcher {
  private readonly allowPrivateNetworks: boolean;
  private readonly maxRedirects: number;
  private readonly maxHtmlBytes: number;
  private readonly userAgent: string;
  private readonly fetchFn: typeof fetch;
  private readonly dnsLookup?: DnsLookupFn;

  constructor(options: HttpFetcherOptions = {}) {
    this.allowPrivateNetworks = options.allowPrivateNetworks ?? true;
    this.maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
    this.maxHtmlBytes = options.maxHtmlBytes ?? DEFAULT_MAX_HTML_BYTES;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.dnsLookup = options.dnsLookup;
  }

  private async sendSingleHop(
    url: string,
    isInternal: boolean,
    signal: AbortSignal,
  ): Promise<Response> {
    if (isInternal) {
      return this.fetchFn(url, {
        method: 'GET',
        headers: {
          'User-Agent': this.userAgent,
          Accept: 'text/html,application/xhtml+xml,*/*',
        },
        redirect: 'manual',
        signal,
      });
    }

    const headResponse = await this.fetchFn(url, {
      method: 'HEAD',
      headers: { 'User-Agent': this.userAgent },
      redirect: 'manual',
      signal,
    });

    if (!HEAD_FALLBACK_STATUSES.has(headResponse.status)) {
      return headResponse;
    }

    await headResponse.body?.cancel();
    return this.fetchFn(url, {
      method: 'GET',
      headers: { 'User-Agent': this.userAgent },
      redirect: 'manual',
      signal,
    });
  }

  async fetch(
    url: string,
    request: HttpFetchRequest,
  ): Promise<FetchPageResult> {
    const startedAt = performance.now();
    const timeoutSignal = AbortSignal.timeout(request.timeoutMs);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : timeoutSignal;

    let currentUrl = url;
    let initialRedirectStatus: number | null = null;
    let redirectCount = 0;

    try {
      while (true) {
        await assertSafeUrl(currentUrl, {
          allowPrivateNetworks: this.allowPrivateNetworks,
          dnsLookup: this.dnsLookup,
        });

        const response = await this.sendSingleHop(
          currentUrl,
          request.isInternal,
          signal,
        );

        const location = response.headers.get('location');
        if (response.status >= 300 && response.status <= 399 && location) {
          await response.body?.cancel();
          initialRedirectStatus ??= response.status;
          redirectCount += 1;

          if (redirectCount > this.maxRedirects) {
            throw new RedirectLoopError(this.maxRedirects, url);
          }

          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }

        const finalClassification = classifyHttpStatus(response.status);
        const resolvedClassification =
          initialRedirectStatus !== null &&
          finalClassification.healthStatus !== 'broken'
            ? classifyHttpStatus(initialRedirectStatus)
            : finalClassification;
        const reportedStatusCode =
          initialRedirectStatus !== null &&
          finalClassification.healthStatus !== 'broken'
            ? initialRedirectStatus
            : response.status;

        let title: string | null = null;
        let links: ExtractedLink[] = [];

        if (
          request.isInternal &&
          finalClassification.healthStatus === 'healthy' &&
          isHtmlContentType(response.headers.get('content-type'))
        ) {
          const html = await readBoundedText(response, this.maxHtmlBytes);
          const extracted = extractHtmlMetadata(html, currentUrl);
          title = extracted.title;
          links = extracted.links;
        } else {
          await response.body?.cancel();
        }

        return {
          finalUrl: currentUrl,
          statusCode: reportedStatusCode,
          healthStatus: resolvedClassification.healthStatus,
          responseTimeMs: Math.max(
            0,
            Math.round(performance.now() - startedAt),
          ),
          errorReason: resolvedClassification.errorReason,
          title,
          links,
        };
      }
    } catch (error) {
      const classification = classifyFetchError(error);
      return {
        finalUrl: currentUrl,
        statusCode: null,
        healthStatus: classification.healthStatus,
        responseTimeMs: Math.max(0, Math.round(performance.now() - startedAt)),
        errorReason: classification.errorReason,
        title: null,
        links: [],
      };
    }
  }
}
