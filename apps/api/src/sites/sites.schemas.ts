import { normalizeUrl } from '@linkguard/shared';
import { CronExpressionParser } from 'cron-parser';
import { z } from 'zod';
import { CrawlRunSummarySchema } from '../crawls/crawls.schemas.js';

const SUPPORTED_TIMEZONES = new Set([
  'UTC',
  ...Intl.supportedValuesOf('timeZone'),
]);

export const FetcherTypeSchema = z.enum(['http', 'playwright']);

export const CronExpressionSchema = z
  .string()
  .trim()
  .refine(
    (value) => {
      if (value.split(/\s+/).length !== 5) {
        return false;
      }
      try {
        CronExpressionParser.parse(value);
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Invalid 5-field cron expression' },
  );

export const TimezoneSchema = z
  .string()
  .trim()
  .refine((value) => SUPPORTED_TIMEZONES.has(value), {
    message: 'Invalid IANA timezone',
  });

export const StartUrlSchema = z
  .string()
  .trim()
  .refine((value) => normalizeUrl(value) !== null, {
    message: 'startUrl must be a valid http or https URL',
  });

const SiteBaseFields = {
  name: z.string().trim().min(1).max(120),
  startUrl: StartUrlSchema,
  fetcherType: FetcherTypeSchema,
  cronExpression: CronExpressionSchema.nullable(),
  timezone: TimezoneSchema,
  maxDepth: z.number().int().min(1).max(10),
  maxPages: z.number().int().min(1).max(5000),
  concurrency: z.number().int().min(1).max(20),
  requestTimeoutMs: z.number().int().min(1000).max(60000),
  respectRobotsTxt: z.boolean(),
  retentionCount: z.number().int().min(1).max(100),
  isActive: z.boolean(),
};

export const CreateSiteSchema = z.object({
  name: SiteBaseFields.name,
  startUrl: SiteBaseFields.startUrl,
  fetcherType: SiteBaseFields.fetcherType.default('http'),
  cronExpression: SiteBaseFields.cronExpression.default(null),
  timezone: SiteBaseFields.timezone.default('UTC'),
  maxDepth: SiteBaseFields.maxDepth.default(3),
  maxPages: SiteBaseFields.maxPages.default(200),
  concurrency: SiteBaseFields.concurrency.default(5),
  requestTimeoutMs: SiteBaseFields.requestTimeoutMs.default(10000),
  respectRobotsTxt: SiteBaseFields.respectRobotsTxt.default(true),
  retentionCount: SiteBaseFields.retentionCount.default(10),
  isActive: SiteBaseFields.isActive.default(true),
});

export type CreateSiteInput = z.infer<typeof CreateSiteSchema>;

export const UpdateSiteSchema = z.object(SiteBaseFields).partial();

export type UpdateSiteInput = z.infer<typeof UpdateSiteSchema>;

export const SiteIdParamSchema = z.object({
  id: z.uuid(),
});

export type SiteIdParam = z.infer<typeof SiteIdParamSchema>;

export const SiteResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  startUrl: z.url(),
  fetcherType: FetcherTypeSchema,
  cronExpression: z.string().nullable(),
  timezone: z.string(),
  maxDepth: z.number().int(),
  maxPages: z.number().int(),
  concurrency: z.number().int(),
  requestTimeoutMs: z.number().int(),
  respectRobotsTxt: z.boolean(),
  retentionCount: z.number().int(),
  isActive: z.boolean(),
  latestRun: CrawlRunSummarySchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type SiteResponse = z.infer<typeof SiteResponseSchema>;

export const SiteListResponseSchema = z.object({
  items: z.array(SiteResponseSchema),
});

export type SiteListResponse = z.infer<typeof SiteListResponseSchema>;

export const ReplaceSiteChannelsSchema = z.object({
  channelIds: z.array(z.uuid()),
});

export type ReplaceSiteChannelsInput = z.infer<
  typeof ReplaceSiteChannelsSchema
>;

export const SiteChannelsResponseSchema = z.object({
  siteId: z.uuid(),
  channelIds: z.array(z.uuid()),
});

export type SiteChannelsResponse = z.infer<typeof SiteChannelsResponseSchema>;
