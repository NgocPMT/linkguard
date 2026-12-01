# LinkGuard

LinkGuard is a self-hosted broken link checker and site link-graph monitor. It crawls your websites using Breadth-First Search (BFS) to map internal pages and verify external outbound links, streams live crawl progress to an interactive force-directed graph dashboard, and dispatches alerts when broken links are detected.

## Planned Capabilities

- **BFS Link Crawler**: Crawls internal pages within a configured depth and page budget, normalizes URLs (preserving query strings while stripping common tracking parameters like `utm_*`, `fbclid`, and `gclid`), optionally respects `robots.txt`, and checks external links as leaf nodes (`HEAD` with `GET` fallback).
- **Hybrid Fetcher**: Fast HTTP + Cheerio HTML parsing by default, with optional headless Chromium (Playwright) support per site for JavaScript-rendered SPAs.
- **3-State Health Classification**: Tracks `healthy` (`2xx`), `warning` (`3xx` redirects, `403`, `429`), and `broken` (`4xx`/`5xx`, timeouts, DNS/TLS/network errors, redirect loops).
- **Manual & Scheduled Crawls**: Powered by BullMQ + Redis with per-site cron schedules, active-crawl deduplication, cancellation support, and configurable snapshot retention.
- **Live Link Graph Dashboard**: React + Vite web UI with real-time Server-Sent Events (SSE) updates and interactive graph inspection (`react-force-graph-2d`).
- **Multi-Channel Alerting**: Reusable notification channels (Discord, Slack, Telegram, and HMAC-signed generic webhooks) with encrypted credentials at rest.
- **Self-Hosted Auth**: Single admin account seeded from environment variables, using `HttpOnly` `SameSite=Lax` JWT cookies behind reverse-proxy HTTPS (Caddy/Nginx) plus `Authorization: Bearer` support for CLI/API scripts.
- **API-First Contract**: NestJS + Zod v4 schemas generate OpenAPI documentation (`/api/docs`) via `@nestjs/swagger` and a typed fetch client in `@linkguard/sdk` via `@hey-api/openapi-ts`.

## Monorepo Structure

```text
.
├── apps/
│   ├── api/            # NestJS v12 API, Drizzle ORM schema/migrations, BullMQ workers
│   └── web/            # Vite + React 19 + Tailwind CSS web dashboard
├── packages/
│   ├── sdk/            # Auto-generated TypeScript fetch client (@hey-api/openapi-ts)
│   └── shared/         # Shared URL normalizer & tracker-stripping utilities
├── docker-compose.yml  # PostgreSQL 17 + Redis 7 for local development
└── .env.example        # Environment variable template
```

## Prerequisites

- **Node.js** `>= 24`
- **pnpm** `>= 12`
- **Docker** and **Docker Compose** (for PostgreSQL 17 and Redis 7)

## Local Setup

1. **Install dependencies**:

   ```bash
   pnpm install
   ```

2. **Configure environment variables**:

   ```bash
   cp .env.example .env
   ```

   Update `JWT_SECRET`, `ENCRYPTION_KEY` (64 hex chars, e.g. `openssl rand -hex 32`), `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in `.env` as needed.

3. **Start PostgreSQL 17 and Redis 7**:

   ```bash
   docker compose up -d --wait
   ```

   If host ports `5432` or `6379` are already in use, override them:

   ```bash
   POSTGRES_PORT=55432 REDIS_PORT=56379 docker compose up -d --wait
   ```

   (Make sure `DATABASE_URL` and `REDIS_URL` in `.env` match those ports.)

4. **Run database migrations**:

   ```bash
   pnpm --filter @linkguard/api db:migrate
   ```

5. **Start the development servers**:

   ```bash
   # Terminal 1: NestJS API (http://localhost:3000, Swagger UI at /api/docs)
   pnpm dev:api

   # Terminal 2: React Web UI (http://localhost:5173, proxies /api -> localhost:3000)
   pnpm dev:web
   ```

## Useful Commands

```bash
# Format & lint
pnpm fmt
pnpm fmt:check
pnpm lint

# Typecheck & build all workspaces
pnpm typecheck
pnpm build

# Unit tests (no DB/Redis required)
pnpm test

# Integration tests (requires PostgreSQL; uses DATABASE_URL)
pnpm test:integration

# Regenerate OpenAPI spec (apps/api/openapi.json) and @linkguard/sdk
pnpm sdk:generate
```
