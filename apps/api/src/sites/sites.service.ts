import { normalizeUrl } from '@linkguard/shared';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { type SiteRecord, SitesRepository } from './sites.repository.js';
import type {
  CreateSiteInput,
  SiteListResponse,
  SiteResponse,
} from './sites.schemas.js';

function toSiteResponse(record: SiteRecord): SiteResponse {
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
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

@Injectable()
export class SitesService {
  constructor(
    @Inject(ENV_CONFIG) private readonly config: EnvConfig,
    private readonly sitesRepository: SitesRepository,
  ) {}

  async create(input: CreateSiteInput): Promise<SiteResponse> {
    if (input.fetcherType === 'playwright' && !this.config.PLAYWRIGHT_ENABLED) {
      throw new BadRequestException(
        'Playwright fetcher is disabled. Set PLAYWRIGHT_ENABLED=true or use fetcherType "http".',
      );
    }

    const normalizedUrl = normalizeUrl(input.startUrl);
    if (!normalizedUrl) {
      throw new BadRequestException(
        'startUrl must be a valid http or https URL',
      );
    }

    const created = await this.sitesRepository.create({
      ...input,
      name: input.name.trim(),
      startUrl: normalizedUrl,
    });
    return toSiteResponse(created);
  }

  async findAll(): Promise<SiteListResponse> {
    const records = await this.sitesRepository.findAll();
    return {
      items: records.map(toSiteResponse),
    };
  }

  async findById(id: string): Promise<SiteResponse> {
    const site = await this.sitesRepository.findById(id);
    if (!site) {
      throw new NotFoundException(`Site ${id} not found`);
    }
    return toSiteResponse(site);
  }
}
