export const CRAWLS_QUEUE_NAME = 'crawls';

export interface CrawlJobPayload {
  crawlRunId: string;
}

export function crawlCancelChannel(crawlRunId: string): string {
  return `crawl:cancel:${crawlRunId}`;
}
