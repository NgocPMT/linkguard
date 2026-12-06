import { normalizeUrl } from '@linkguard/shared';
import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ChannelsRepository } from '../channels/channels.repository.js';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { CrawlsRepository } from '../crawls/crawls.repository.js';
import {
  type CrawlRunRecord,
  toCrawlRunSummary,
} from '../crawls/crawls.schemas.js';
import { SiteSchedulerService } from './site-scheduler.service.js';
import { type SiteRecord, SitesRepository } from './sites.repository.js';
import type {
  CreateSiteInput,
  SiteChannelsResponse,
  SiteListResponse,
  SiteResponse,
  UpdateSiteInput,
} from './sites.schemas.js';

function toSiteResponse(
  record: SiteRecord,
  latestRun: CrawlRunRecord | null = null,
): SiteResponse {
  return {
    id: record.id,
    name: record.name,
    startUrl: record.startUrl,
    fetcherType: record.fetcherType,
    cronExpression: record.cronExpression,
    timezone: record.timezone,
    maxDepth: record.maxDepth,
    maxPages: record.maxPages,
    concurrency: record.concurrency,
    requestTimeoutMs: record.requestTimeoutMs,
    respectRobotsTxt: record.respectRobotsTxt,
    retentionCount: record.retentionCount,
    isActive: record.isActive,
    latestRun: latestRun ? toCrawlRunSummary(latestRun) : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

@Injectable()
export class SitesService {
  constructor(
    @Inject(ENV_CONFIG) private readonly config: EnvConfig,
    private readonly sitesRepository: SitesRepository,
    private readonly channelsRepository: ChannelsRepository,
    @Optional()
    @Inject(forwardRef(() => CrawlsRepository))
    private readonly crawlsRepository?: CrawlsRepository,
    @Optional()
    private readonly schedulerService?: SiteSchedulerService,
  ) {}

  async create(input: CreateSiteInput): Promise<SiteResponse> {
    this.assertFetcherEnabled(input.fetcherType);

    const created = await this.sitesRepository.create({
      ...input,
      name: input.name.trim(),
      startUrl: this.normalizeStartUrl(input.startUrl),
    });
    await this.schedulerService?.syncSiteSchedule(created);
    return toSiteResponse(created, null);
  }

  async findAll(): Promise<SiteListResponse> {
    const records = await this.sitesRepository.findAll();
    const latestBySite = this.crawlsRepository
      ? await this.crawlsRepository.findLatestBySiteIds(
          records.map((site) => site.id),
        )
      : new Map<string, CrawlRunRecord>();
    return {
      items: records.map((record) =>
        toSiteResponse(record, latestBySite.get(record.id) ?? null),
      ),
    };
  }

  async findById(id: string): Promise<SiteResponse> {
    const site = await this.sitesRepository.findById(id);
    if (!site) {
      throw new NotFoundException(`Site ${id} not found`);
    }
    const latestBySite = this.crawlsRepository
      ? await this.crawlsRepository.findLatestBySiteIds([site.id])
      : new Map<string, CrawlRunRecord>();
    return toSiteResponse(site, latestBySite.get(site.id) ?? null);
  }

  async update(id: string, input: UpdateSiteInput): Promise<SiteResponse> {
    if (input.fetcherType !== undefined) {
      this.assertFetcherEnabled(input.fetcherType);
    }

    const updated = await this.sitesRepository.update(id, {
      ...input,
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.startUrl !== undefined
        ? { startUrl: this.normalizeStartUrl(input.startUrl) }
        : {}),
    });
    if (!updated) {
      throw new NotFoundException(`Site ${id} not found`);
    }
    await this.schedulerService?.syncSiteSchedule(updated);
    const latestBySite = this.crawlsRepository
      ? await this.crawlsRepository.findLatestBySiteIds([updated.id])
      : new Map<string, CrawlRunRecord>();
    return toSiteResponse(updated, latestBySite.get(updated.id) ?? null);
  }

  async delete(id: string): Promise<void> {
    const existing = await this.sitesRepository.findById(id);
    if (!existing) {
      throw new NotFoundException(`Site ${id} not found`);
    }

    const latestBySite = this.crawlsRepository
      ? await this.crawlsRepository.findLatestBySiteIds([id])
      : new Map<string, CrawlRunRecord>();
    const latestRun = latestBySite.get(id);
    const activeRunningCrawlId =
      latestRun && latestRun.status === 'running' ? latestRun.id : null;

    await this.schedulerService?.removeSiteSchedule(id, activeRunningCrawlId);
    await this.sitesRepository.delete(id);
  }

  async replaceChannels(
    siteId: string,
    channelIds: string[],
  ): Promise<SiteChannelsResponse> {
    const site = await this.sitesRepository.findById(siteId);
    if (!site) {
      throw new NotFoundException(`Site ${siteId} not found`);
    }

    const uniqueChannelIds = [...new Set(channelIds)];
    if (uniqueChannelIds.length > 0) {
      const existingIds =
        await this.channelsRepository.findExistingIds(uniqueChannelIds);
      if (existingIds.length !== uniqueChannelIds.length) {
        const existingSet = new Set(existingIds);
        const missing = uniqueChannelIds.filter((id) => !existingSet.has(id));
        throw new BadRequestException(
          `Unknown notification channel IDs: ${missing.join(', ')}`,
        );
      }
    }

    await this.sitesRepository.replaceChannels(siteId, uniqueChannelIds);
    return {
      siteId,
      channelIds: uniqueChannelIds,
    };
  }

  private assertFetcherEnabled(fetcherType: 'http' | 'playwright'): void {
    if (fetcherType === 'playwright' && !this.config.PLAYWRIGHT_ENABLED) {
      throw new BadRequestException(
        'Playwright fetcher is disabled. Set PLAYWRIGHT_ENABLED=true or use fetcherType "http".',
      );
    }
  }

  private normalizeStartUrl(rawUrl: string): string {
    const normalizedUrl = normalizeUrl(rawUrl);
    if (!normalizedUrl) {
      throw new BadRequestException(
        'startUrl must be a valid http or https URL',
      );
    }
    return normalizedUrl;
  }
}
