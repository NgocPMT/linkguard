import { describe, expect, it } from 'vitest';
import { RedirectLoopError, SsrfBlockedError } from './crawler.types.js';
import { classifyFetchError, classifyHttpStatus } from './health-classifier.js';

describe('classifyHttpStatus', () => {
  it('classifies 2xx status codes as healthy with null errorReason', () => {
    expect(classifyHttpStatus(200)).toEqual({
      healthStatus: 'healthy',
      errorReason: null,
    });
    expect(classifyHttpStatus(201)).toEqual({
      healthStatus: 'healthy',
      errorReason: null,
    });
    expect(classifyHttpStatus(204)).toEqual({
      healthStatus: 'healthy',
      errorReason: null,
    });
  });

  it('classifies 3xx redirect status codes as warning', () => {
    for (const status of [300, 301, 302, 307, 308]) {
      expect(classifyHttpStatus(status)).toEqual({
        healthStatus: 'warning',
        errorReason: `HTTP_${status}`,
      });
    }
  });

  it('classifies 403 and 429 as warning', () => {
    expect(classifyHttpStatus(403)).toEqual({
      healthStatus: 'warning',
      errorReason: 'HTTP_403',
    });
    expect(classifyHttpStatus(429)).toEqual({
      healthStatus: 'warning',
      errorReason: 'HTTP_429',
    });
  });

  it('classifies 4xx/5xx client and server errors (except 403/429) as broken', () => {
    for (const status of [400, 401, 404, 410, 422, 500, 502, 503]) {
      expect(classifyHttpStatus(status)).toEqual({
        healthStatus: 'broken',
        errorReason: `HTTP_${status}`,
      });
    }
  });

  it('classifies out-of-range status codes as broken', () => {
    expect(classifyHttpStatus(100)).toEqual({
      healthStatus: 'broken',
      errorReason: 'HTTP_100',
    });
    expect(classifyHttpStatus(600)).toEqual({
      healthStatus: 'broken',
      errorReason: 'HTTP_600',
    });
  });
});

describe('classifyFetchError', () => {
  it('classifies AbortError and TimeoutError as TIMEOUT', () => {
    expect(
      classifyFetchError(
        new DOMException('The operation was aborted', 'AbortError'),
      ),
    ).toEqual({
      healthStatus: 'broken',
      errorReason: 'TIMEOUT',
    });
    expect(
      classifyFetchError(new DOMException('Signal timed out', 'TimeoutError')),
    ).toEqual({
      healthStatus: 'broken',
      errorReason: 'TIMEOUT',
    });
  });

  it('classifies DNS lookup failures as ENOTFOUND', () => {
    const directError = Object.assign(
      new Error('getaddrinfo ENOTFOUND nope.invalid'),
      {
        code: 'ENOTFOUND',
      },
    );
    const fetchCauseError = new TypeError('fetch failed', {
      cause: Object.assign(new Error('getaddrinfo EAI_AGAIN nope.invalid'), {
        code: 'EAI_AGAIN',
      }),
    });

    expect(classifyFetchError(directError)).toEqual({
      healthStatus: 'broken',
      errorReason: 'ENOTFOUND',
    });
    expect(classifyFetchError(fetchCauseError)).toEqual({
      healthStatus: 'broken',
      errorReason: 'ENOTFOUND',
    });
  });

  it('classifies RedirectLoopError as REDIRECT_LOOP', () => {
    expect(
      classifyFetchError(new RedirectLoopError(5, 'https://example.com/loop')),
    ).toEqual({
      healthStatus: 'broken',
      errorReason: 'REDIRECT_LOOP',
    });
  });

  it('classifies SsrfBlockedError as SSRF_BLOCKED', () => {
    expect(
      classifyFetchError(
        new SsrfBlockedError('http://127.0.0.1/admin', 'private IP'),
      ),
    ).toEqual({
      healthStatus: 'broken',
      errorReason: 'SSRF_BLOCKED',
    });
  });

  it('classifies socket, TLS, and unknown errors as NETWORK_ERROR', () => {
    const refused = new TypeError('fetch failed', {
      cause: Object.assign(new Error('connect ECONNREFUSED'), {
        code: 'ECONNREFUSED',
      }),
    });
    const reset = Object.assign(new Error('socket hang up'), {
      code: 'ECONNRESET',
    });
    const tls = Object.assign(new Error('self-signed certificate'), {
      code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });

    expect(classifyFetchError(refused)).toEqual({
      healthStatus: 'broken',
      errorReason: 'NETWORK_ERROR',
    });
    expect(classifyFetchError(reset)).toEqual({
      healthStatus: 'broken',
      errorReason: 'NETWORK_ERROR',
    });
    expect(classifyFetchError(tls)).toEqual({
      healthStatus: 'broken',
      errorReason: 'NETWORK_ERROR',
    });
    expect(classifyFetchError('unexpected failure')).toEqual({
      healthStatus: 'broken',
      errorReason: 'NETWORK_ERROR',
    });
  });
});
