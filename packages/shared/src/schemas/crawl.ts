import { z } from 'zod';

export const crawlStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
]);

export const healthStatusSchema = z.enum(['healthy', 'warning', 'broken']);
export const crawlTriggerSchema = z.enum(['manual', 'scheduled']);

export const listCrawlsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).optional(),
});

export const graphQuerySchema = z.object({
  health: z.enum(['all', 'healthy', 'warning', 'broken']).default('all'),
  scope: z.enum(['all', 'internal', 'external']).default('all'),
});

export type CrawlStatus = z.infer<typeof crawlStatusSchema>;
export type HealthStatus = z.infer<typeof healthStatusSchema>;
export type CrawlTrigger = z.infer<typeof crawlTriggerSchema>;
export type ListCrawlsQuery = z.infer<typeof listCrawlsQuerySchema>;
export type GraphQuery = z.infer<typeof graphQuerySchema>;
