import { desc, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const fetcherTypeEnum = pgEnum('fetcher_type', ['http', 'playwright']);

export const channelTypeEnum = pgEnum('channel_type', [
  'discord',
  'slack',
  'telegram',
  'webhook',
]);

export const crawlTriggerEnum = pgEnum('crawl_trigger', [
  'manual',
  'scheduled',
]);

export const crawlStatusEnum = pgEnum('crawl_status', [
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
]);

export const healthStatusEnum = pgEnum('health_status', [
  'healthy',
  'warning',
  'broken',
]);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedById: uuid('replaced_by_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('refresh_tokens_user_id_idx').on(table.userId),
    index('refresh_tokens_family_id_idx').on(table.familyId),
  ],
);

export const sites = pgTable('sites', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  startUrl: text('start_url').notNull(),
  fetcherType: fetcherTypeEnum('fetcher_type').notNull().default('http'),
  cronExpression: text('cron_expression'),
  timezone: text('timezone').notNull().default('UTC'),
  maxDepth: integer('max_depth').notNull().default(3),
  maxPages: integer('max_pages').notNull().default(200),
  concurrency: integer('concurrency').notNull().default(5),
  requestTimeoutMs: integer('request_timeout_ms').notNull().default(10000),
  respectRobotsTxt: boolean('respect_robots_txt').notNull().default(true),
  retentionCount: integer('retention_count').notNull().default(10),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const notificationChannels = pgTable('notification_channels', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  type: channelTypeEnum('type').notNull(),
  encryptedConfig: text('encrypted_config').notNull(),
  isEnabled: boolean('is_enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const siteChannels = pgTable(
  'site_channels',
  {
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => notificationChannels.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.channelId] })],
);

export const crawlRuns = pgTable(
  'crawl_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    trigger: crawlTriggerEnum('trigger').notNull(),
    status: crawlStatusEnum('status').notNull().default('queued'),
    bullJobId: text('bull_job_id'),
    totalUrls: integer('total_urls').notNull().default(0),
    healthyCount: integer('healthy_count').notNull().default(0),
    warningCount: integer('warning_count').notNull().default(0),
    brokenCount: integer('broken_count').notNull().default(0),
    graphPrunedAt: timestamp('graph_pruned_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('crawl_runs_site_created_idx').on(
      table.siteId,
      desc(table.createdAt),
    ),
    uniqueIndex('crawl_runs_one_active_per_site_idx')
      .on(table.siteId)
      .where(sql`${table.status} IN ('queued', 'running')`),
  ],
);

export const crawlNodes = pgTable(
  'crawl_nodes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    crawlRunId: uuid('crawl_run_id')
      .notNull()
      .references(() => crawlRuns.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    isInternal: boolean('is_internal').notNull(),
    depth: integer('depth').notNull(),
    statusCode: integer('status_code'),
    healthStatus: healthStatusEnum('health_status').notNull(),
    responseTimeMs: integer('response_time_ms'),
    errorReason: text('error_reason'),
    title: text('title'),
    checkedAt: timestamp('checked_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('crawl_nodes_run_url_idx').on(table.crawlRunId, table.url),
    index('crawl_nodes_run_health_idx').on(
      table.crawlRunId,
      table.healthStatus,
    ),
  ],
);

export const crawlEdges = pgTable(
  'crawl_edges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    crawlRunId: uuid('crawl_run_id')
      .notNull()
      .references(() => crawlRuns.id, { onDelete: 'cascade' }),
    sourceNodeId: uuid('source_node_id')
      .notNull()
      .references(() => crawlNodes.id, { onDelete: 'cascade' }),
    targetNodeId: uuid('target_node_id')
      .notNull()
      .references(() => crawlNodes.id, { onDelete: 'cascade' }),
    anchorText: text('anchor_text'),
  },
  (table) => [
    uniqueIndex('crawl_edges_run_src_tgt_idx').on(
      table.crawlRunId,
      table.sourceNodeId,
      table.targetNodeId,
    ),
    index('crawl_edges_run_target_idx').on(
      table.crawlRunId,
      table.targetNodeId,
    ),
  ],
);
