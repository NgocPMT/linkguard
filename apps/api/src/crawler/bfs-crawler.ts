import { isInternalUrl, normalizeUrl } from '@linkguard/shared';
import type {
  CrawlCallbacks,
  CrawlConfig,
  CrawlEdgeEvent,
  CrawlResult,
  Fetcher,
} from './fetcher.interface.js';
import {
  fetchRobotsTxt,
  type FetchRobotsTxtOptions,
  type RobotsRules,
} from './robots-parser.js';

interface QueueItem {
  url: string;
  depth: number;
  isInternal: boolean;
}

export interface BfsCrawlerOptions {
  fetcher: Fetcher;
  fetchRobotsFn?: (
    siteOriginUrl: string,
    options?: FetchRobotsTxtOptions,
  ) => Promise<RobotsRules>;
}

export interface BfsCrawlExecutionOptions {
  signal?: AbortSignal;
  callbacks?: CrawlCallbacks;
}

interface CrawlState {
  rootUrl: string;
  config: CrawlConfig;
  robotsRules: RobotsRules | null;
  visited: Set<string>;
  checkedNodes: Set<string>;
  pendingEdgesByTarget: Map<string, CrawlEdgeEvent[]>;
  totalInternalQueued: number;
  totalUrls: number;
  healthyCount: number;
  warningCount: number;
  brokenCount: number;
}

/**
 * Orchestrates strict level-order BFS website crawls with bounded concurrency,
 * depth and page limits, robots.txt filtering, cycle handling, and cancellation.
 */
export class BfsCrawler {
  private readonly fetcher: Fetcher;
  private readonly fetchRobotsFn: (
    siteOriginUrl: string,
    options?: FetchRobotsTxtOptions,
  ) => Promise<RobotsRules>;

  constructor(options: BfsCrawlerOptions) {
    this.fetcher = options.fetcher;
    this.fetchRobotsFn = options.fetchRobotsFn ?? fetchRobotsTxt;
  }

  async crawl(
    config: CrawlConfig,
    options: BfsCrawlExecutionOptions = {},
  ): Promise<CrawlResult> {
    const rootUrl = normalizeUrl(config.startUrl);
    if (!rootUrl) {
      throw new Error(`Invalid crawl startUrl: ${config.startUrl}`);
    }

    const signal = options.signal;
    const robotsRules = config.respectRobotsTxt
      ? await this.fetchRobotsFn(rootUrl, {
          allowPrivateNetworks: config.allowPrivateNetworks ?? true,
          signal,
        })
      : null;

    if (signal?.aborted) {
      return {
        status: 'cancelled',
        totalUrls: 0,
        healthyCount: 0,
        warningCount: 0,
        brokenCount: 0,
      };
    }

    const state: CrawlState = {
      rootUrl,
      config,
      robotsRules,
      visited: new Set([rootUrl]),
      checkedNodes: new Set(),
      pendingEdgesByTarget: new Map(),
      totalInternalQueued: 1,
      totalUrls: 0,
      healthyCount: 0,
      warningCount: 0,
      brokenCount: 0,
    };

    let currentLevel: QueueItem[] = [
      { url: rootUrl, depth: 0, isInternal: true },
    ];

    while (currentLevel.length > 0 && !signal?.aborted) {
      currentLevel = await this.processLevel(
        currentLevel,
        state,
        signal,
        options.callbacks,
      );
    }

    return {
      status: signal?.aborted ? 'cancelled' : 'completed',
      totalUrls: state.totalUrls,
      healthyCount: state.healthyCount,
      warningCount: state.warningCount,
      brokenCount: state.brokenCount,
    };
  }

  private async processLevel(
    levelItems: QueueItem[],
    state: CrawlState,
    signal: AbortSignal | undefined,
    callbacks: CrawlCallbacks | undefined,
  ): Promise<QueueItem[]> {
    const nextLevel: QueueItem[] = [];
    const workerCount = Math.min(
      Math.max(1, state.config.concurrency),
      levelItems.length,
    );
    let cursor = 0;

    const runWorker = async (): Promise<void> => {
      while (!signal?.aborted) {
        const index = cursor;
        cursor += 1;
        const item = levelItems[index];
        if (!item) {
          return;
        }
        await this.processItem(item, state, nextLevel, signal, callbacks);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    return nextLevel;
  }

  private async processItem(
    item: QueueItem,
    state: CrawlState,
    nextLevel: QueueItem[],
    signal: AbortSignal | undefined,
    callbacks: CrawlCallbacks | undefined,
  ): Promise<void> {
    const result = await this.fetcher.fetch(item.url, {
      isInternal: item.isInternal,
      timeoutMs: state.config.requestTimeoutMs,
      signal,
    });

    if (signal?.aborted) {
      return;
    }

    state.totalUrls += 1;
    if (result.healthStatus === 'healthy') {
      state.healthyCount += 1;
    } else if (result.healthStatus === 'warning') {
      state.warningCount += 1;
    } else {
      state.brokenCount += 1;
    }

    await callbacks?.onNodeChecked?.({
      url: item.url,
      finalUrl: result.finalUrl,
      isInternal: item.isInternal,
      depth: item.depth,
      statusCode: result.statusCode,
      healthStatus: result.healthStatus,
      responseTimeMs: result.responseTimeMs,
      errorReason: result.errorReason,
      title: result.title,
    });

    state.checkedNodes.add(item.url);

    const pendingEdges = state.pendingEdgesByTarget.get(item.url);
    if (pendingEdges) {
      state.pendingEdgesByTarget.delete(item.url);
      for (const edge of pendingEdges) {
        await callbacks?.onEdgeDiscovered?.(edge);
      }
    }

    if (
      !item.isInternal ||
      item.depth >= state.config.maxDepth ||
      result.links.length === 0
    ) {
      return;
    }

    const immediateEdges: CrawlEdgeEvent[] = [];
    for (const link of result.links) {
      const targetUrl = link.url;
      const targetIsInternal = isInternalUrl(targetUrl, state.rootUrl);

      if (!state.visited.has(targetUrl)) {
        if (targetIsInternal) {
          if (state.robotsRules && !state.robotsRules.isAllowed(targetUrl)) {
            continue;
          }
          if (state.totalInternalQueued >= state.config.maxPages) {
            continue;
          }
          state.visited.add(targetUrl);
          state.totalInternalQueued += 1;
          nextLevel.push({
            url: targetUrl,
            depth: item.depth + 1,
            isInternal: true,
          });
        } else {
          state.visited.add(targetUrl);
          nextLevel.push({
            url: targetUrl,
            depth: item.depth + 1,
            isInternal: false,
          });
        }
      }

      if (!state.visited.has(targetUrl)) {
        continue;
      }

      const edge: CrawlEdgeEvent = {
        sourceUrl: item.url,
        targetUrl,
        anchorText: link.anchorText,
      };
      if (state.checkedNodes.has(targetUrl)) {
        immediateEdges.push(edge);
      } else {
        const queued = state.pendingEdgesByTarget.get(targetUrl);
        if (queued) {
          queued.push(edge);
        } else {
          state.pendingEdgesByTarget.set(targetUrl, [edge]);
        }
      }
    }

    for (const edge of immediateEdges) {
      await callbacks?.onEdgeDiscovered?.(edge);
    }
  }
}
