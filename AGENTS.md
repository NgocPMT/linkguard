# AGENTS.md

## Monorepo Layout

- `apps/api`: NestJS v12 backend (`@linkguard/api`), Drizzle ORM (`src/db/`), BullMQ workers. See [apps/api/AGENTS.md](apps/api/AGENTS.md) for NestJS-specific conventions.
- `apps/web`: Vite + React 19 + Tailwind CSS frontend (`@linkguard/web`).
- `packages/sdk`: Generated TypeScript fetch client (`@linkguard/sdk`) built from `apps/api/openapi.json` via `@hey-api/openapi-ts`. Never hand-edit `packages/sdk/src/generated/`.
- `packages/shared`: Pure shared utilities (`@linkguard/shared`), such as URL normalization and tracker stripping.

## API-First Workflow

- Define request/response Zod v4 schemas and OpenAPI metadata in `apps/api` using `StandardSchemaValidationPipe` and `zodToOpenApiSchema` (`apps/api/src/openapi/openapi.ts`).
- After changing API endpoints or schemas, run `pnpm sdk:generate` to regenerate `apps/api/openapi.json` and `packages/sdk/src/generated/`.
- `apps/web` must consume the API through `@linkguard/sdk` rather than duplicating request/response types in `packages/shared`.

## Backend Architecture & Test Boundaries

- **Repository pattern**: Keep Drizzle ORM queries and database transactions in `*.repository.ts` files. Keep business logic in `*.service.ts` files.
- **Unit tests (`apps/api/src/**/*.spec.ts`, `packages/shared/src/**/*.spec.ts`, `packages/sdk/src/**/*.spec.ts`)**: Co-located alongside source files. Mock repositories in memory and never require a running database or Redis instance.
- **Integration tests (`apps/api/test/integration/**/*.spec.ts`)**: Run via `pnpm test:integration` (`vitest.config.integration.ts`) against real PostgreSQL and Redis instances to test SQL migrations, unique constraints, transactions, and queries.

## ESM & Tooling

- All workspace packages use `"type": "module"`. In `apps/api`, `packages/shared`, and `packages/sdk`, relative imports must end in `.js`, and `import.meta.dirname` replaces `__dirname`.
- Before committing, ensure formatting (`pnpm fmt:check`), linting (`pnpm lint`), typechecking (`pnpm typecheck`), builds (`pnpm build`), unit tests (`pnpm test`), and integration tests (`pnpm test:integration`) pass.
