import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelsRepository } from '../channels/channels.repository.js';
import type { EnvConfig } from '../config/env.js';
import type { SiteRecord, SitesRepository } from './sites.repository.js';
import { CreateSiteSchema, UpdateSiteSchema } from './sites.schemas.js';
import { SitesService } from './sites.service.js';

function makeConfig(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return {
    NODE_ENV: 'test',
    PORT: 3001,
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'test-jwt-secret-that-is-at-least-32-chars!',
    JWT_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_SECONDS: 604800,
    ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
    TRUST_PROXY: false,
    COOKIE_SECURE: 'auto',
    PLAYWRIGHT_ENABLED: false,
    ALLOW_PRIVATE_NETWORKS: true,
    ADMIN_EMAIL: 'admin@example.com',
    ADMIN_PASSWORD: 'correcthorsebatterystaple',
    ...overrides,
  };
}

function makeSiteRecord(overrides: Partial<SiteRecord> = {}): SiteRecord {
  return {
    id: '01950000-0000-7000-8000-000000000001',
    name: 'Docs Site',
    startUrl: 'https://docs.example.com/',
    fetcherType: 'http',
    cronExpression: null,
    timezone: 'UTC',
    maxDepth: 3,
    maxPages: 200,
    concurrency: 5,
    requestTimeoutMs: 10000,
    respectRobotsTxt: true,
    retentionCount: 10,
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('CreateSiteSchema', () => {
  it('validates valid url, cron, and timezone', () => {
    const parsed = CreateSiteSchema.parse({
      name: '  Example Docs  ',
      startUrl: 'https://docs.example.com/guide?utm_source=x&page=2#intro',
      cronExpression: '0 */6 * * *',
      timezone: 'America/New_York',
    });

    expect(parsed.name).toBe('Example Docs');
    expect(parsed.startUrl).toBe(
      'https://docs.example.com/guide?utm_source=x&page=2#intro',
    );
    expect(parsed.cronExpression).toBe('0 */6 * * *');
    expect(parsed.timezone).toBe('America/New_York');
  });

  it('rejects invalid URLs, cron expressions, timezones, and numeric bounds', () => {
    expect(
      CreateSiteSchema.safeParse({
        name: 'Bad URL',
        startUrl: 'ftp://example.com',
      }).success,
    ).toBe(false);

    expect(
      CreateSiteSchema.safeParse({
        name: 'Bad Cron',
        startUrl: 'https://example.com',
        cronExpression: 'not-a-cron',
      }).success,
    ).toBe(false);

    expect(
      CreateSiteSchema.safeParse({
        name: 'Bad TZ',
        startUrl: 'https://example.com',
        timezone: 'Mars/Olympus',
      }).success,
    ).toBe(false);

    expect(
      CreateSiteSchema.safeParse({
        name: 'Bad Depth',
        startUrl: 'https://example.com',
        maxDepth: 11,
      }).success,
    ).toBe(false);
  });
});

describe('SitesService', () => {
  const createMock = vi.fn<SitesRepository['create']>();
  const findAllMock = vi.fn<SitesRepository['findAll']>();
  const findByIdMock = vi.fn<SitesRepository['findById']>();
  const updateMock = vi.fn<SitesRepository['update']>();
  const deleteMock = vi.fn<SitesRepository['delete']>();
  const replaceChannelsMock = vi.fn<SitesRepository['replaceChannels']>();
  const findExistingChannelIdsMock =
    vi.fn<ChannelsRepository['findExistingIds']>();
  const mockRepo = {
    create: createMock,
    findAll: findAllMock,
    findById: findByIdMock,
    update: updateMock,
    delete: deleteMock,
    replaceChannels: replaceChannelsMock,
  } as unknown as SitesRepository;
  const mockChannelsRepo = {
    findExistingIds: findExistingChannelIdsMock,
  } as unknown as ChannelsRepository;

  beforeEach(() => {
    createMock.mockReset();
    findAllMock.mockReset();
    findByIdMock.mockReset();
    updateMock.mockReset();
    deleteMock.mockReset();
    replaceChannelsMock.mockReset();
    findExistingChannelIdsMock.mockReset();
  });

  it('creates a site and serializes timestamps', async () => {
    const record = makeSiteRecord();
    createMock.mockResolvedValue(record);
    const service = new SitesService(makeConfig(), mockRepo, mockChannelsRepo);

    const created = await service.create({
      name: 'Docs Site',
      startUrl: 'https://docs.example.com/?utm_source=newsletter#top',
      fetcherType: 'http',
      cronExpression: null,
      timezone: 'UTC',
      maxDepth: 3,
      maxPages: 200,
      concurrency: 5,
      requestTimeoutMs: 10000,
      respectRobotsTxt: true,
      retentionCount: 10,
      isActive: true,
    });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        startUrl: 'https://docs.example.com/',
      }),
    );
    expect(created).toEqual({
      ...record,
      latestRun: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('rejects fetcherType playwright with a clear hint when PLAYWRIGHT_ENABLED is false', async () => {
    const service = new SitesService(
      makeConfig({ PLAYWRIGHT_ENABLED: false }),
      mockRepo,
      mockChannelsRepo,
    );

    await expect(
      service.create({
        name: 'SPA Site',
        startUrl: 'https://spa.example.com/',
        fetcherType: 'playwright',
        cronExpression: null,
        timezone: 'UTC',
        maxDepth: 3,
        maxPages: 200,
        concurrency: 5,
        requestTimeoutMs: 10000,
        respectRobotsTxt: true,
        retentionCount: 10,
        isActive: true,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('allows fetcherType playwright when PLAYWRIGHT_ENABLED is true', async () => {
    const record = makeSiteRecord({ fetcherType: 'playwright' });
    createMock.mockResolvedValue(record);
    const service = new SitesService(
      makeConfig({ PLAYWRIGHT_ENABLED: true }),
      mockRepo,
      mockChannelsRepo,
    );

    const created = await service.create({
      name: 'SPA Site',
      startUrl: 'https://spa.example.com/',
      fetcherType: 'playwright',
      cronExpression: null,
      timezone: 'UTC',
      maxDepth: 3,
      maxPages: 200,
      concurrency: 5,
      requestTimeoutMs: 10000,
      respectRobotsTxt: true,
      retentionCount: 10,
      isActive: true,
    });

    expect(created.fetcherType).toBe('playwright');
  });

  it('returns wrapped { items } from findAll', async () => {
    const record = makeSiteRecord();
    findAllMock.mockResolvedValue([record]);
    const service = new SitesService(makeConfig(), mockRepo, mockChannelsRepo);

    const result = await service.findAll();
    expect(result).toEqual({
      items: [
        {
          ...record,
          latestRun: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
  });

  it('returns site by id or throws NotFoundException when missing', async () => {
    const record = makeSiteRecord();
    findByIdMock.mockResolvedValueOnce(record).mockResolvedValueOnce(null);
    const service = new SitesService(makeConfig(), mockRepo, mockChannelsRepo);

    await expect(service.findById(record.id)).resolves.toMatchObject({
      id: record.id,
    });
    await expect(service.findById(record.id)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('UpdateSiteSchema does not inject defaults for omitted fields', () => {
    const parsed = UpdateSiteSchema.parse({ name: '  Renamed  ' });
    expect(parsed).toEqual({ name: 'Renamed' });
  });

  it('updates partial site fields, normalizes startUrl, enforces PLAYWRIGHT_ENABLED, or throws NotFoundException', async () => {
    const record = makeSiteRecord({
      name: 'Updated Docs',
      startUrl: 'https://docs.example.com/v2',
      cronExpression: null,
    });
    updateMock.mockResolvedValueOnce(record).mockResolvedValueOnce(null);
    const service = new SitesService(
      makeConfig({ PLAYWRIGHT_ENABLED: false }),
      mockRepo,
      mockChannelsRepo,
    );

    await expect(
      service.update(record.id, { fetcherType: 'playwright' }),
    ).rejects.toThrow(BadRequestException);
    expect(updateMock).not.toHaveBeenCalled();

    const updated = await service.update(record.id, {
      name: '  Updated Docs  ',
      startUrl: 'https://docs.example.com/v2?utm_source=x#top',
      cronExpression: null,
    });
    expect(updateMock).toHaveBeenCalledWith(record.id, {
      name: 'Updated Docs',
      startUrl: 'https://docs.example.com/v2',
      cronExpression: null,
    });
    expect(updated.name).toBe('Updated Docs');

    await expect(
      service.update(record.id, { name: 'Missing' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('deletes a site or throws NotFoundException when missing', async () => {
    const record = makeSiteRecord();
    findByIdMock.mockResolvedValueOnce(record).mockResolvedValueOnce(null);
    deleteMock.mockResolvedValueOnce(record);
    const service = new SitesService(makeConfig(), mockRepo, mockChannelsRepo);

    await expect(service.delete(record.id)).resolves.toBeUndefined();
    await expect(service.delete(record.id)).rejects.toThrow(NotFoundException);
  });

  it('replaces site channels, deduplicates IDs, validates unknown channels, or throws NotFoundException', async () => {
    const record = makeSiteRecord();
    const channelA = '01950000-0000-7000-8000-000000000101';
    const channelB = '01950000-0000-7000-8000-000000000102';
    const service = new SitesService(makeConfig(), mockRepo, mockChannelsRepo);

    findByIdMock.mockResolvedValueOnce(null);
    await expect(
      service.replaceChannels(record.id, [channelA]),
    ).rejects.toThrow(NotFoundException);

    findByIdMock.mockResolvedValueOnce(record);
    findExistingChannelIdsMock.mockResolvedValueOnce([channelA]);
    await expect(
      service.replaceChannels(record.id, [channelA, channelB]),
    ).rejects.toThrow(BadRequestException);
    expect(replaceChannelsMock).not.toHaveBeenCalled();

    findByIdMock.mockResolvedValueOnce(record);
    findExistingChannelIdsMock.mockResolvedValueOnce([channelA, channelB]);
    replaceChannelsMock.mockResolvedValueOnce(undefined);

    const res = await service.replaceChannels(record.id, [
      channelA,
      channelB,
      channelA,
    ]);
    expect(findExistingChannelIdsMock).toHaveBeenLastCalledWith([
      channelA,
      channelB,
    ]);
    expect(replaceChannelsMock).toHaveBeenCalledWith(record.id, [
      channelA,
      channelB,
    ]);
    expect(res).toEqual({
      siteId: record.id,
      channelIds: [channelA, channelB],
    });
  });
});
