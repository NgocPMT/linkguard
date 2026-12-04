import { normalizeUrl } from '@linkguard/shared';
import { CronExpressionParser } from 'cron-parser';
import { z } from 'zod';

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
  .transform((value, ctx) => {
    const normalized = normalizeUrl(value);
    if (!normalized) {
      ctx.addIssue({
        code: 'custom',
        message: 'startUrl must be a valid http or https URL',
      });
      return z.NEVER;
    }
    return normalized;
  });

export const CreateSiteSchema = z.object({
  name: z.string().trim().min(1).max(120),
  startUrl: StartUrlSchema,
  fetcherType: FetcherTypeSchema.default('http'),
  cronExpression: CronExpressionSchema.nullable().default(null),
  timezone: TimezoneSchema.default('UTC'),
  maxDepth: z.number().int().min(1).max(10).default(3),
  maxPages: z.number().int().min(1).max(5000).default(200),
  concurrency: z.number().int().min(1).max(20).default(5),
  requestTimeoutMs: z.number().int().min(1000).max(60000).default(10000),
  respectRobotsTxt: z.boolean().default(true),
  retentionCount: z.number().int().min(1).max(100).default(10),
  isActive: z.boolean().default(true),
});

export type CreateSiteInput = z.infer<typeof CreateSiteSchema>;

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
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type SiteResponse = z.infer<typeof SiteResponseSchema>;

export const SiteListResponseSchema = z.object({
  items: z.array(SiteResponseSchema),
});

export type SiteListResponse = z.infer<typeof SiteListResponseSchema>;
