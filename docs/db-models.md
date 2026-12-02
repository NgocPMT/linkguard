# LinkGuard database models

This document describes the PostgreSQL schema defined in [schema.ts](../apps/api/src/db/schema.ts) using Drizzle ORM.

## Entity-relationship overview

![LinkGuard database ERD](diagrams/db-erd.png)

## PostgreSQL enums

| Enum name       | Values                                                            | Usage                                                   |
| :-------------- | :---------------------------------------------------------------- | :------------------------------------------------------ |
| `fetcher_type`  | `'http'`, `'playwright'`                                          | Strategy used to fetch and render pages during a crawl. |
| `channel_type`  | `'discord'`, `'slack'`, `'telegram'`, `'webhook'`                 | Delivery platform for a notification channel.           |
| `crawl_trigger` | `'manual'`, `'scheduled'`                                         | How a crawl run was initiated.                          |
| `crawl_status`  | `'queued'`, `'running'`, `'completed'`, `'failed'`, `'cancelled'` | Lifecycle state of a crawl run.                         |
| `health_status` | `'healthy'`, `'warning'`, `'broken'`                              | Health classification of a checked URL node.            |

## Tables

### 1. `users`

Stores application user accounts for single-tenant authentication. Because LinkGuard is designed for self-hosted deployments, all monitored sites and notification channels belong to the instance rather than individual users.

#### Relations

None. No other table references `users.id` because the schema is single-tenant.

#### Indexes and constraints

- Primary key on `id`.
- Unique constraint on `email`.

#### Fields

| Field           | Drizzle property | Type          | Nullable | Default           | Description                                  |
| :-------------- | :--------------- | :------------ | :------- | :---------------- | :------------------------------------------- |
| `id`            | `id`             | `uuid`        |          | `defaultRandom()` | Unique identifier for the user.              |
| `email`         | `email`          | `text`        |          |                   | Unique user email address used for login.    |
| `password_hash` | `passwordHash`   | `text`        |          |                   | Hashed user password.                        |
| `created_at`    | `createdAt`      | `timestamptz` |          | `defaultNow()`    | Timestamp when the user account was created. |

### 2. `sites`

Stores monitored website configurations, crawl boundaries, fetcher settings, schedules, and retention limits.

#### Relations

- One-to-many from `sites.id` to `crawl_runs.site_id` with cascade delete.
- Many-to-many between `sites` and `notification_channels` through `site_channels`.

#### Indexes and constraints

- Primary key on `id`.

#### Fields

| Field                | Drizzle property   | Type           | Nullable | Default           | Description                                               |
| :------------------- | :----------------- | :------------- | :------- | :---------------- | :-------------------------------------------------------- |
| `id`                 | `id`               | `uuid`         |          | `defaultRandom()` | Unique identifier for the monitored site.                 |
| `name`               | `name`             | `text`         |          |                   | Display name for the site.                                |
| `start_url`          | `startUrl`         | `text`         |          |                   | Entry-point URL where crawls begin.                       |
| `fetcher_type`       | `fetcherType`      | `fetcher_type` |          | `'http'`          | Fetcher engine used to crawl pages.                       |
| `cron_expression`    | `cronExpression`   | `text`         | X        |                   | Optional cron schedule for automated crawls.              |
| `timezone`           | `timezone`         | `text`         |          | `'UTC'`           | IANA timezone used to evaluate `cron_expression`.         |
| `max_depth`          | `maxDepth`         | `integer`      |          | `3`               | Maximum link depth from `start_url` to crawl.             |
| `max_pages`          | `maxPages`         | `integer`      |          | `200`             | Maximum number of pages to inspect per crawl run.         |
| `concurrency`        | `concurrency`      | `integer`      |          | `5`               | Maximum concurrent page requests during a crawl.          |
| `request_timeout_ms` | `requestTimeoutMs` | `integer`      |          | `10000`           | Per-request timeout in milliseconds.                      |
| `respect_robots_txt` | `respectRobotsTxt` | `boolean`      |          | `true`            | Whether the crawler obeys the target site's `robots.txt`. |
| `retention_count`    | `retentionCount`   | `integer`      |          | `10`              | Number of recent crawl graphs retained before pruning.    |
| `is_active`          | `isActive`         | `boolean`      |          | `true`            | Whether the site is active for scheduled crawls.          |
| `created_at`         | `createdAt`        | `timestamptz`  |          | `defaultNow()`    | Timestamp when the site was created.                      |
| `updated_at`         | `updatedAt`        | `timestamptz`  |          | `defaultNow()`    | Timestamp when the site configuration was last updated.   |

### 3. `notification_channels`

Stores alert destination configurations with encrypted credentials or webhook URLs.

#### Relations

- Many-to-many between `notification_channels` and `sites` through `site_channels`.

#### Indexes and constraints

- Primary key on `id`.

#### Fields

| Field              | Drizzle property  | Type           | Nullable | Default           | Description                                                       |
| :----------------- | :---------------- | :------------- | :------- | :---------------- | :---------------------------------------------------------------- |
| `id`               | `id`              | `uuid`         |          | `defaultRandom()` | Unique identifier for the notification channel.                   |
| `name`             | `name`            | `text`         |          |                   | Display label for the channel.                                    |
| `type`             | `type`            | `channel_type` |          |                   | Channel provider type.                                            |
| `encrypted_config` | `encryptedConfig` | `text`         |          |                   | Encrypted payload containing channel credentials or webhook URLs. |
| `is_enabled`       | `isEnabled`       | `boolean`      |          | `true`            | Whether notifications are enabled for this channel.               |
| `created_at`       | `createdAt`       | `timestamptz`  |          | `defaultNow()`    | Timestamp when the channel was created.                           |
| `updated_at`       | `updatedAt`       | `timestamptz`  |          | `defaultNow()`    | Timestamp when the channel was last updated.                      |

### 4. `site_channels`

Join table that links monitored sites to notification channels that receive alerts for their crawl results.

#### Relations

- Many-to-one from `site_channels.site_id` to `sites.id` with cascade delete.
- Many-to-one from `site_channels.channel_id` to `notification_channels.id` with cascade delete.

#### Indexes and constraints

- Composite primary key on `(site_id, channel_id)`.

#### Fields

| Field        | Drizzle property | Type   | Nullable | Default | Description                                |
| :----------- | :--------------- | :----- | :------- | :------ | :----------------------------------------- |
| `site_id`    | `siteId`         | `uuid` |          |         | Foreign key to `sites.id`.                 |
| `channel_id` | `channelId`      | `uuid` |          |         | Foreign key to `notification_channels.id`. |

### 5. `crawl_runs`

Tracks individual crawl executions for a site, job queue linkage, aggregate link health counts, lifecycle timestamps, and graph pruning state.

#### Relations

- Many-to-one from `crawl_runs.site_id` to `sites.id` with cascade delete.
- One-to-many from `crawl_runs.id` to `crawl_nodes.crawl_run_id` with cascade delete.
- One-to-many from `crawl_runs.id` to `crawl_edges.crawl_run_id` with cascade delete.

#### Indexes and constraints

- Primary key on `id`.
- `crawl_runs_site_created_idx` on `(site_id, created_at DESC)`. Supports fetching a site's crawl history in reverse chronological order.
- `crawl_runs_one_active_per_site_idx` unique partial index on `(site_id)` where `status IN ('queued', 'running')`. Guarantees at most one active crawl per site.

#### Fields

| Field             | Drizzle property | Type            | Nullable | Default           | Description                                                                       |
| :---------------- | :--------------- | :-------------- | :------- | :---------------- | :-------------------------------------------------------------------------------- |
| `id`              | `id`             | `uuid`          |          | `defaultRandom()` | Unique identifier for the crawl run.                                              |
| `site_id`         | `siteId`         | `uuid`          |          |                   | Foreign key to `sites.id`.                                                        |
| `trigger`         | `trigger`        | `crawl_trigger` |          |                   | Whether the crawl was triggered manually or on a schedule.                        |
| `status`          | `status`         | `crawl_status`  |          | `'queued'`        | Current execution state of the crawl run.                                         |
| `bull_job_id`     | `bullJobId`      | `text`          | X        |                   | BullMQ job ID associated with this run.                                           |
| `total_urls`      | `totalUrls`      | `integer`       |          | `0`               | Total number of URLs discovered or checked in this run.                           |
| `healthy_count`   | `healthyCount`   | `integer`       |          | `0`               | Count of URLs classified as `healthy`.                                            |
| `warning_count`   | `warningCount`   | `integer`       |          | `0`               | Count of URLs classified as `warning`.                                            |
| `broken_count`    | `brokenCount`    | `integer`       |          | `0`               | Count of URLs classified as `broken`.                                             |
| `graph_pruned_at` | `graphPrunedAt`  | `timestamptz`   | X        |                   | Timestamp when detailed node and edge graph data was pruned per retention policy. |
| `started_at`      | `startedAt`      | `timestamptz`   | X        |                   | Timestamp when crawl execution started.                                           |
| `finished_at`     | `finishedAt`     | `timestamptz`   | X        |                   | Timestamp when crawl execution finished.                                          |
| `error_message`   | `errorMessage`   | `text`          | X        |                   | Top-level error message if the crawl run failed.                                  |
| `created_at`      | `createdAt`      | `timestamptz`   |          | `defaultNow()`    | Timestamp when the crawl run record was created.                                  |

### 6. `crawl_nodes`

Stores each unique URL discovered and checked within a crawl run, along with its HTTP status, health classification, latency, and page title.

#### Relations

- Many-to-one from `crawl_nodes.crawl_run_id` to `crawl_runs.id` with cascade delete.
- One-to-many from `crawl_nodes.id` to `crawl_edges.source_node_id` with cascade delete.
- One-to-many from `crawl_nodes.id` to `crawl_edges.target_node_id` with cascade delete.

#### Indexes and constraints

- Primary key on `id`.
- `crawl_nodes_run_url_idx` unique index on `(crawl_run_id, url)`. Each URL appears at most once per crawl run.
- `crawl_nodes_run_health_idx` on `(crawl_run_id, health_status)`. Supports filtering nodes by health status within a run.

#### Fields

| Field              | Drizzle property | Type            | Nullable | Default           | Description                                                                 |
| :----------------- | :--------------- | :-------------- | :------- | :---------------- | :-------------------------------------------------------------------------- |
| `id`               | `id`             | `uuid`          |          | `defaultRandom()` | Unique identifier for the crawl node.                                       |
| `crawl_run_id`     | `crawlRunId`     | `uuid`          |          |                   | Foreign key to `crawl_runs.id`.                                             |
| `url`              | `url`            | `text`          |          |                   | Normalized URL of the checked page or resource.                             |
| `is_internal`      | `isInternal`     | `boolean`       |          |                   | Whether the URL belongs to the target site's internal origin.               |
| `depth`            | `depth`          | `integer`       |          |                   | Hop distance from the site's `start_url`.                                   |
| `status_code`      | `statusCode`     | `integer`       | X        |                   | HTTP response status code, if a response was received.                      |
| `health_status`    | `healthStatus`   | `health_status` |          |                   | Computed health classification.                                             |
| `response_time_ms` | `responseTimeMs` | `integer`       | X        |                   | Request round-trip duration in milliseconds.                                |
| `error_reason`     | `errorReason`    | `text`          | X        |                   | Failure or warning reason, such as a timeout, network error, or HTTP error. |
| `title`            | `title`          | `text`          | X        |                   | Extracted HTML `<title>` of the page.                                       |
| `checked_at`       | `checkedAt`      | `timestamptz`   |          | `defaultNow()`    | Timestamp when the URL was checked.                                         |

### 7. `crawl_edges`

Stores directed hyperlinks from a source node to a target node within a crawl run to form the crawl link graph.

#### Relations

- Many-to-one from `crawl_edges.crawl_run_id` to `crawl_runs.id` with cascade delete.
- Many-to-one from `crawl_edges.source_node_id` to `crawl_nodes.id` with cascade delete.
- Many-to-one from `crawl_edges.target_node_id` to `crawl_nodes.id` with cascade delete.

#### Indexes and constraints

- Primary key on `id`.
- `crawl_edges_run_src_tgt_idx` unique index on `(crawl_run_id, source_node_id, target_node_id)`. Prevents duplicate directed edges between the same pair of nodes in a run.
- `crawl_edges_run_target_idx` on `(crawl_run_id, target_node_id)`. Supports finding all pages that link to a given target node.

#### Fields

| Field            | Drizzle property | Type   | Nullable | Default           | Description                                                                 |
| :--------------- | :--------------- | :----- | :------- | :---------------- | :-------------------------------------------------------------------------- |
| `id`             | `id`             | `uuid` |          | `defaultRandom()` | Unique identifier for the edge.                                             |
| `crawl_run_id`   | `crawlRunId`     | `uuid` |          |                   | Foreign key to `crawl_runs.id`.                                             |
| `source_node_id` | `sourceNodeId`   | `uuid` |          |                   | Foreign key to `crawl_nodes.id` for the origin page containing the link.    |
| `target_node_id` | `targetNodeId`   | `uuid` |          |                   | Foreign key to `crawl_nodes.id` for the destination pointed to by the link. |
| `anchor_text`    | `anchorText`     | `text` | X        |                   | Visible anchor text of the hyperlink.                                       |
