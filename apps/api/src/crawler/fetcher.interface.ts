import type { FetchPageResult, HealthStatus } from './crawler.types.js';

export interface FetchRequest {
  isInternal: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface Fetcher {
  fetch(url: string, request: FetchRequest): Promise<FetchPageResult>;
  close?(): Promise<void>;
}

export interface CrawlConfig {
  startUrl: string;
  maxDepth: number;
  maxPages: number;
  concurrency: number;
  requestTimeoutMs: number;
  respectRobotsTxt: boolean;
  allowPrivateNetworks?: boolean;
}

export interface CrawlNodeEvent {
  url: string;
  finalUrl: string;
  isInternal: boolean;
  depth: number;
  statusCode: number | null;
  healthStatus: HealthStatus;
  responseTimeMs: number;
  errorReason: string | null;
  title: string | null;
}

export interface CrawlEdgeEvent {
  sourceUrl: string;
  targetUrl: string;
  anchorText: string | null;
}

export interface CrawlCallbacks {
  onNodeChecked?: (node: CrawlNodeEvent) => void | Promise<void>;
  onEdgeDiscovered?: (edge: CrawlEdgeEvent) => void | Promise<void>;
}

export interface CrawlResult {
  status: 'completed' | 'cancelled';
  totalUrls: number;
  healthyCount: number;
  warningCount: number;
  brokenCount: number;
}
