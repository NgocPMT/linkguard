import { z } from 'zod';

export const fetcherTypeSchema = z.enum(['http', 'playwright']);

export const httpUrlSchema = z.url().refine((value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}, 'URL must use http or https protocol');

export const createSiteSchema = z.object({
  name: z.string().trim().min(1).max(100),
  startUrl: httpUrlSchema,
  fetcherType: fetcherTypeSchema.default('http'),
  cronExpression: z.string().trim().min(1).nullable().optional(),
  timezone: z.string().trim().min(1).default('UTC'),
  maxDepth: z.number().int().min(0).max(10).default(3),
  maxPages: z.number().int().min(1).max(5000).default(200),
  concurrency: z.number().int().min(1).max(20).default(5),
  requestTimeoutMs: z.number().int().min(1000).max(30000).default(10000),
  respectRobotsTxt: z.boolean().default(true),
  retentionCount: z.number().int().min(1).max(100).default(10),
  isActive: z.boolean().default(true),
  channelIds: z.array(z.uuid()).default([]),
});

export const updateSiteSchema = createSiteSchema.partial();

export const updateSiteChannelsSchema = z.object({
  channelIds: z.array(z.uuid()),
});

export type FetcherType = z.infer<typeof fetcherTypeSchema>;
export type CreateSiteInput = z.infer<typeof createSiteSchema>;
export type UpdateSiteInput = z.infer<typeof updateSiteSchema>;
export type UpdateSiteChannelsInput = z.infer<typeof updateSiteChannelsSchema>;
