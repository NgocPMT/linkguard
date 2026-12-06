import { Injectable } from '@nestjs/common';
import { CrawlsRepository } from './crawls.repository.js';

@Injectable()
export class CrawlRetentionService {
  constructor(private readonly crawlsRepo: CrawlsRepository) {}

  async pruneSiteRuns(siteId: string, retentionCount: number): Promise<number> {
    if (retentionCount < 1) {
      return 0;
    }
    return this.crawlsRepo.pruneExcessRunGraphs(siteId, retentionCount);
  }
}
