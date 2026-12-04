export type HealthStatus = 'healthy' | 'warning' | 'broken';

export interface HealthClassification {
  healthStatus: HealthStatus;
  errorReason: string | null;
}

export interface ExtractedLink {
  url: string;
  anchorText: string | null;
}

export interface FetchPageResult {
  finalUrl: string;
  statusCode: number | null;
  healthStatus: HealthStatus;
  responseTimeMs: number;
  errorReason: string | null;
  title: string | null;
  links: ExtractedLink[];
}

export class RedirectLoopError extends Error {
  constructor(
    public readonly maxRedirects: number,
    public readonly url: string,
  ) {
    super(`Exceeded maximum of ${maxRedirects} redirects for ${url}`);
    this.name = 'RedirectLoopError';
  }
}

export class SsrfBlockedError extends Error {
  constructor(
    public readonly url: string,
    reason: string,
  ) {
    super(`Blocked URL (${reason}): ${url}`);
    this.name = 'SsrfBlockedError';
  }
}
