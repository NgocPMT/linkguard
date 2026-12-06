import type {
  CrawlRunResponse,
  GraphEdge,
  GraphNode,
} from './crawls.schemas.js';

export const CRAWLS_QUEUE_NAME = 'crawls';

export type CrawlJobPayload = { crawlRunId: string } | { siteId: string };

export function crawlCancelChannel(crawlRunId: string): string {
  return `crawl:cancel:${crawlRunId}`;
}

export function crawlEventsChannel(crawlRunId: string): string {
  return `crawl:events:${crawlRunId}`;
}

export type CrawlStreamEvent =
  | {
      type: 'snapshot';
      data: {
        run: CrawlRunResponse;
        nodes: GraphNode[];
        edges: GraphEdge[];
      };
    }
  | {
      type: 'node:checked';
      data: {
        node: GraphNode;
        counts: {
          totalUrls: number;
          healthyCount: number;
          warningCount: number;
          brokenCount: number;
        };
      };
    }
  | {
      type: 'edge:discovered';
      data: {
        edge: GraphEdge;
      };
    }
  | {
      type: 'run:finished';
      data: {
        run: CrawlRunResponse;
      };
    };

export type CrawlPublishedEvent = Exclude<
  CrawlStreamEvent,
  { type: 'snapshot' }
>;
