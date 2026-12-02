import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { assertSameOriginForCookieRequest } from './origin-check.js';

function makeRequest(
  headers: Record<string, string | undefined>,
  options: { protocol?: string; host?: string } = {},
): Request {
  const protocol = options.protocol ?? 'http';
  const host = options.host ?? 'localhost:3000';

  return {
    headers: {
      host,
      ...headers,
    },
    protocol,
    get(name: string) {
      if (name.toLowerCase() === 'host') {
        return host;
      }
      return undefined;
    },
  } as unknown as Request;
}

describe('assertSameOriginForCookieRequest', () => {
  it('allows requests with neither Origin nor Referer headers', () => {
    expect(() =>
      assertSameOriginForCookieRequest(makeRequest({}), undefined),
    ).not.toThrow();
  });

  it('allows requests whose Origin matches CORS_ORIGIN', () => {
    expect(() =>
      assertSameOriginForCookieRequest(
        makeRequest({ origin: 'https://app.example.com' }),
        'https://app.example.com',
      ),
    ).not.toThrow();
  });

  it('allows requests whose Origin matches the request host when CORS_ORIGIN is unset', () => {
    expect(() =>
      assertSameOriginForCookieRequest(
        makeRequest(
          { origin: 'https://links.example.com' },
          { protocol: 'https', host: 'links.example.com' },
        ),
        undefined,
      ),
    ).not.toThrow();
  });

  it('allows requests whose Referer origin matches when Origin is absent', () => {
    expect(() =>
      assertSameOriginForCookieRequest(
        makeRequest({ referer: 'https://app.example.com/settings?tab=auth' }),
        'https://app.example.com',
      ),
    ).not.toThrow();
  });

  it('rejects mismatched Origin or Referer with ForbiddenException', () => {
    expect(() =>
      assertSameOriginForCookieRequest(
        makeRequest({ origin: 'https://evil.example.com' }),
        'https://app.example.com',
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      assertSameOriginForCookieRequest(
        makeRequest({ referer: 'https://evil.example.com/page' }),
        'https://app.example.com',
      ),
    ).toThrow(ForbiddenException);
  });

  it('rejects malformed Origin or Referer headers', () => {
    expect(() =>
      assertSameOriginForCookieRequest(
        makeRequest({ origin: 'not-a-url' }),
        'https://app.example.com',
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      assertSameOriginForCookieRequest(
        makeRequest({ referer: 'not-a-url' }),
        'https://app.example.com',
      ),
    ).toThrow(ForbiddenException);
  });
});
