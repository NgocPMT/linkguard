import {
  type HealthClassification,
  RedirectLoopError,
  SsrfBlockedError,
} from './crawler.types.js';

const DNS_NOT_FOUND_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN']);

/**
 * Classifies an HTTP status code into LinkGuard's 3-state health model.
 */
export function classifyHttpStatus(statusCode: number): HealthClassification {
  if (statusCode >= 200 && statusCode <= 299) {
    return { healthStatus: 'healthy', errorReason: null };
  }

  if (statusCode >= 300 && statusCode <= 399) {
    return { healthStatus: 'warning', errorReason: `HTTP_${statusCode}` };
  }

  if (statusCode === 403 || statusCode === 429) {
    return { healthStatus: 'warning', errorReason: `HTTP_${statusCode}` };
  }

  return { healthStatus: 'broken', errorReason: `HTTP_${statusCode}` };
}

function getErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 5 && typeof current === 'object' && current !== null;
    depth++
  ) {
    const record = current as { code?: unknown; cause?: unknown };
    if (typeof record.code === 'string') {
      return record.code;
    }
    current = record.cause;
  }
  return undefined;
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

/**
 * Maps runtime fetch, DNS, redirect-loop, and SSRF exceptions to broken health reasons.
 */
export function classifyFetchError(error: unknown): HealthClassification {
  if (error instanceof RedirectLoopError) {
    return { healthStatus: 'broken', errorReason: 'REDIRECT_LOOP' };
  }

  if (error instanceof SsrfBlockedError) {
    return { healthStatus: 'broken', errorReason: 'SSRF_BLOCKED' };
  }

  if (isTimeoutError(error)) {
    return { healthStatus: 'broken', errorReason: 'TIMEOUT' };
  }

  const code = getErrorCode(error);
  if (code && DNS_NOT_FOUND_CODES.has(code)) {
    return { healthStatus: 'broken', errorReason: 'ENOTFOUND' };
  }

  return { healthStatus: 'broken', errorReason: 'NETWORK_ERROR' };
}
