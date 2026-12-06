import { z } from 'zod';
import type { crawlRuns } from '../db/schema.js';

export type CrawlRunRecord = typeof crawlRuns.$inferSelect;

export const CrawlTriggerSchema = z.enum(['manual', 'scheduled']);
export type CrawlTrigger = z.infer<typeof CrawlTriggerSchema>;

export const CrawlStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'cancelled',
  'failed',
]);
export type CrawlStatus = z.infer<typeof CrawlStatusSchema>;

export const CrawlIdParamSchema = z.object({
  id: z.uuid(),
});
export type CrawlIdParam = z.infer<typeof CrawlIdParamSchema>;

export const CrawlListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.uuid().optional(),
});
export type CrawlListQuery = z.infer<typeof CrawlListQuerySchema>;

export const CrawlRunSummarySchema = z.object({
  id: z.uuid(),
  status: CrawlStatusSchema,
  trigger: CrawlTriggerSchema,
  totalUrls: z.number().int(),
  healthyCount: z.number().int(),
  warningCount: z.number().int(),
  brokenCount: z.number().int(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type CrawlRunSummary = z.infer<typeof CrawlRunSummarySchema>;

export const CrawlRunResponseSchema = CrawlRunSummarySchema.extend({
  siteId: z.uuid(),
  bullJobId: z.string().nullable(),
  graphPrunedAt: z.iso.datetime().nullable(),
  errorMessage: z.string().nullable(),
});
export type CrawlRunResponse = z.infer<typeof CrawlRunResponseSchema>;

export const CrawlRunListResponseSchema = z.object({
  items: z.array(CrawlRunResponseSchema),
  nextCursor: z.uuid().nullable(),
});
export type CrawlRunListResponse = z.infer<typeof CrawlRunListResponseSchema>;

export const CrawlHealthStatusSchema = z.enum(['healthy', 'warning', 'broken']);
export type CrawlHealthStatus = z.infer<typeof CrawlHealthStatusSchema>;

export const CrawlGraphHealthFilterSchema = z.enum([
  'all',
  'healthy',
  'warning',
  'broken',
]);
export type CrawlGraphHealthFilter = z.infer<
  typeof CrawlGraphHealthFilterSchema
>;

export const CrawlGraphScopeFilterSchema = z.enum([
  'all',
  'internal',
  'external',
]);
export type CrawlGraphScopeFilter = z.infer<typeof CrawlGraphScopeFilterSchema>;

export const CrawlGraphQuerySchema = z.object({
  health: CrawlGraphHealthFilterSchema.default('all'),
  scope: CrawlGraphScopeFilterSchema.default('all'),
});
export type CrawlGraphQuery = z.infer<typeof CrawlGraphQuerySchema>;

export const GraphNodeSchema = z.object({
  id: z.uuid(),
  url: z.string(),
  isInternal: z.boolean(),
  depth: z.number().int(),
  statusCode: z.number().int().nullable(),
  healthStatus: CrawlHealthStatusSchema,
  responseTimeMs: z.number().int().nullable(),
  errorReason: z.string().nullable(),
  title: z.string().nullable(),
});
export type GraphNode = z.infer<typeof GraphNodeSchema>;

export const GraphEdgeSchema = z.object({
  id: z.uuid(),
  source: z.uuid(),
  target: z.uuid(),
  anchorText: z.string().nullable(),
});
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export const CrawlGraphResponseSchema = z.object({
  crawlRunId: z.uuid(),
  pruned: z.boolean(),
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
});
export type CrawlGraphResponse = z.infer<typeof CrawlGraphResponseSchema>;

export function toCrawlRunSummary(record: CrawlRunRecord): CrawlRunSummary {
  return {
    id: record.id,
    status: record.status,
    trigger: record.trigger,
    totalUrls: record.totalUrls,
    healthyCount: record.healthyCount,
    warningCount: record.warningCount,
    brokenCount: record.brokenCount,
    startedAt: record.startedAt ? record.startedAt.toISOString() : null,
    finishedAt: record.finishedAt ? record.finishedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
  };
}

export function toCrawlRunResponse(record: CrawlRunRecord): CrawlRunResponse {
  return {
    ...toCrawlRunSummary(record),
    siteId: record.siteId,
    bullJobId: record.bullJobId,
    graphPrunedAt: record.graphPrunedAt
      ? record.graphPrunedAt.toISOString()
      : null,
    errorMessage: record.errorMessage,
  };
}
