# LinkGuard

LinkGuard is a self-hosted broken link checker and site link-graph monitor. It crawls websites with Breadth-First Search to map internal pages and check external outbound links, streams live crawl progress to a force-directed graph dashboard, and sends alerts when broken links appear.

## Planned capabilities

- **BFS link crawler.** Crawls internal pages within a configured depth and page budget, normalizes URLs while preserving query strings and stripping tracking parameters such as `utm_*`, `fbclid`, and `gclid`, optionally follows `robots.txt`, and checks external links as leaf nodes using `HEAD` with a `GET` fallback.
- **Hybrid fetcher.** Uses HTTP and Cheerio HTML parsing by default, with optional headless Chromium via Playwright per site for JavaScript-rendered single-page applications.
- **Three-state health classification.** Classifies every checked URL as `healthy` for `2xx`, `warning` for `3xx` redirects, `403`, or `429`, and `broken` for remaining `4xx` or `5xx` responses, timeouts, DNS or TLS errors, network errors, and redirect loops.
- **Manual and scheduled crawls.** Runs jobs through BullMQ and Redis with per-site cron schedules, active-crawl deduplication, cancellation, and configurable snapshot retention.
- **Live link graph dashboard.** Streams crawl events over Server-Sent Events to a React and Vite dashboard rendered with `react-force-graph-2d`.
- **Multi-channel alerting.** Stores encrypted credentials at rest for Discord, Slack, Telegram, and HMAC-signed webhook channels.
- **Self-hosted authentication.** Seeds a single admin account from environment variables and issues `HttpOnly` `SameSite=Lax` JWT cookies behind reverse-proxy HTTPS such as Caddy or Nginx, with `Authorization: Bearer` support for scripts.
- **API-first contract.** Defines Zod v4 schemas in NestJS to serve OpenAPI documentation at `/api/docs` via `@nestjs/swagger` and generate a typed fetch client in `@linkguard/sdk` via `@hey-api/openapi-ts`.

## Monorepo structure

```text
.
├── apps/
│   ├── api/            # NestJS v12 API, Drizzle ORM schema and migrations, BullMQ workers
│   └── web/            # Vite, React 19, and Tailwind CSS web dashboard
├── packages/
│   ├── sdk/            # Generated TypeScript fetch client from @hey-api/openapi-ts
│   └── shared/         # Shared URL normalizer and tracker-stripping utilities
├── docker-compose.yml  # PostgreSQL 17 and Redis 7 for local development
└── .env.example        # Environment variable template
```

## Prerequisites

- Node.js 24 or later
- pnpm 12 or later
- Docker and Docker Compose for PostgreSQL 17 and Redis 7

## Local setup

1. Install dependencies.

   ```bash
   pnpm install
   ```

2. Copy the environment template to `.env`.

   ```bash
   cp .env.example .env
   ```

   Set `JWT_SECRET`, a 64-character hex `ENCRYPTION_KEY` generated with `openssl rand -hex 32`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in `.env`.

3. Start PostgreSQL 17 and Redis 7.

   ```bash
   docker compose up -d --wait
   ```

   If host ports `5432` or `6379` are already allocated, override them and update `DATABASE_URL` and `REDIS_URL` in `.env` to match.

   ```bash
   POSTGRES_PORT=55432 REDIS_PORT=56379 docker compose up -d --wait
   ```

4. Run database migrations.

   ```bash
   pnpm --filter @linkguard/api db:migrate
   ```

5. Start the API and web development servers in separate terminals.

   ```bash
   # NestJS API on http://localhost:3000 with Swagger UI at /api/docs
   pnpm dev:api

   # React web UI on http://localhost:5173, proxying /api to localhost:3000
   pnpm dev:web
   ```

## Useful commands

```bash
# Format and lint
pnpm fmt
pnpm fmt:check
pnpm lint

# Typecheck and build all workspaces
pnpm typecheck
pnpm build

# Unit tests without database or Redis
pnpm test

# Integration tests against PostgreSQL using DATABASE_URL
pnpm test:integration

# Regenerate apps/api/openapi.json and packages/sdk
pnpm sdk:generate
```
