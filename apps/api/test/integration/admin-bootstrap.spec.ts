import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminBootstrapService } from '../../src/auth/admin-bootstrap.service.js';
import { PasswordService } from '../../src/auth/password.service.js';
import type { EnvConfig } from '../../src/config/env.js';
import * as schema from '../../src/db/schema.js';
import { UsersRepository } from '../../src/users/users.repository.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';

function makeConfig(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return {
    NODE_ENV: 'test',
    PORT: 3000,
    DATABASE_URL: databaseUrl,
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    JWT_SECRET: 'integration-test-secret-at-least-32',
    JWT_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_SECONDS: 604800,
    ENCRYPTION_KEY: '0'.repeat(64),
    ADMIN_EMAIL: '  Admin@LinkGuard.Local  ',
    ADMIN_PASSWORD: 'InitialPassword123!',
    TRUST_PROXY: false,
    COOKIE_SECURE: 'auto',
    PLAYWRIGHT_ENABLED: false,
    ALLOW_PRIVATE_NETWORKS: true,
    ...overrides,
  };
}

describe('AdminBootstrapService Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let usersRepository: UsersRepository;
  let passwordService: PasswordService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    usersRepository = new UsersRepository(db);
    passwordService = new PasswordService({ logN: 10 });
  });

  beforeEach(async () => {
    await db.delete(schema.users);
    delete process.env.LINKGUARD_SKIP_BOOTSTRAP;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('seeds one admin user with normalized email and preserves existing hash on subsequent runs', async () => {
    const firstBoot = new AdminBootstrapService(
      makeConfig(),
      usersRepository,
      passwordService,
    );
    await firstBoot.ensureAdminUser();

    const rowsAfterFirst = await db.select().from(schema.users);
    expect(rowsAfterFirst).toHaveLength(1);
    const seeded = rowsAfterFirst[0];
    expect(seeded?.email).toBe('admin@linkguard.local');

    if (!seeded) {
      throw new Error('Expected seeded admin user');
    }

    await expect(
      passwordService.verify('InitialPassword123!', seeded.passwordHash),
    ).resolves.toBe(true);

    const secondBoot = new AdminBootstrapService(
      makeConfig({ ADMIN_PASSWORD: 'DifferentPassword999!' }),
      usersRepository,
      passwordService,
    );
    await secondBoot.ensureAdminUser();

    const rowsAfterSecond = await db.select().from(schema.users);
    expect(rowsAfterSecond).toHaveLength(1);
    expect(rowsAfterSecond[0]?.passwordHash).toBe(seeded.passwordHash);
    await expect(
      passwordService.verify(
        'DifferentPassword999!',
        rowsAfterSecond[0]?.passwordHash,
      ),
    ).resolves.toBe(false);
  });
});
