export const CRAWLS_QUEUE_NAME = 'crawls';

export type CrawlJobPayload = { crawlRunId: string } | { siteId: string };

export function crawlCancelChannel(crawlRunId: string): string {
  return `crawl:cancel:${crawlRunId}`;
}
