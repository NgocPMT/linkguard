import { describe, expect, it, vi } from 'vitest';
import { CrawlRetentionService } from './crawl-retention.service.js';
import type { CrawlsRepository } from './crawls.repository.js';

describe('CrawlRetentionService', () => {
  it('delegates transactional graph pruning for the site to CrawlsRepository', async () => {
    const pruneExcessRunGraphs = vi.fn().mockResolvedValue(2);
    const repo = {
      pruneExcessRunGraphs,
    } as unknown as CrawlsRepository;

    const service = new CrawlRetentionService(repo);
    const prunedCount = await service.pruneSiteRuns(
      '11111111-1111-4111-8111-111111111111',
      5,
    );

    expect(prunedCount).toBe(2);
    expect(pruneExcessRunGraphs).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      5,
    );
  });

  it('skips pruning when retentionCount is less than 1', async () => {
    const pruneExcessRunGraphs = vi.fn();
    const repo = {
      pruneExcessRunGraphs,
    } as unknown as CrawlsRepository;

    const service = new CrawlRetentionService(repo);
    const prunedCount = await service.pruneSiteRuns(
      '11111111-1111-4111-8111-111111111111',
      0,
    );

    expect(prunedCount).toBe(0);
    expect(pruneExcessRunGraphs).not.toHaveBeenCalled();
  });
});
