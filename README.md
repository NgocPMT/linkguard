# LinkGuard

LinkGuard is a self-hosted broken link checker and site link monitor. It scans your websites, maps how pages link to each other, shows live scan progress on an interactive graph, and sends alerts when links break.

## Planned capabilities

- **Full site scanning.** Follows internal links across your site within your depth and page limits, strips tracking parameters from URLs, optionally respects `robots.txt`, and checks external links.
- **Standard and JavaScript sites.** Scans static pages quickly by default, and can render JavaScript-heavy sites in a headless browser when enabled per site.
- **Clear link health.** Marks every checked link as healthy, warning, or broken for redirects, blocked pages, missing pages, timeouts, and network errors.
- **Manual and scheduled runs.** Lets you start scans on demand or run them on a recurring schedule, cancel active scans, and choose how many past snapshots to keep.
- **Live link graph.** Shows scan progress as it happens and lets you inspect broken links and the pages that link to them on an interactive graph.
- **Alerts where you work.** Sends notifications to Discord, Slack, Telegram, or custom webhooks whenever a scan finds broken links.
- **Private admin access.** Protects the dashboard with an admin login and supports API tokens for scripts.

## Monorepo structure

```text
.
├── apps/
│   ├── api/            # Backend server, database migrations, and background jobs
│   └── web/            # Web dashboard
├── packages/
│   ├── sdk/            # Generated API client
│   └── shared/         # Shared URL utilities
├── docker-compose.yml  # PostgreSQL 17 and Redis 7 for local development
└── .env.example        # Environment variable template
```

## Prerequisites

- Node.js 24 or later
- pnpm 12 or later
- Docker and Docker Compose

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

3. Start PostgreSQL and Redis.

   ```bash
   docker compose up -d --wait
   ```

   If host ports `5432` or `6379` are already in use, override them and update `DATABASE_URL` and `REDIS_URL` in `.env` to match.

   ```bash
   POSTGRES_PORT=55432 REDIS_PORT=56379 docker compose up -d --wait
   ```

4. Run database migrations.

   ```bash
   pnpm --filter @linkguard/api db:migrate
   ```

5. Start the API and web development servers in separate terminals.

   ```bash
   # API server on http://localhost:3000 with API docs at /api/docs
   pnpm dev:api

   # Web dashboard on http://localhost:5173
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

# Unit tests
pnpm test

# Integration tests against PostgreSQL
pnpm test:integration

# Regenerate API spec and client SDK
pnpm sdk:generate
```
