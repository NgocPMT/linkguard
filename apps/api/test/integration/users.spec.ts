import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { UsersRepository } from '../../src/users/users.repository.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';

describe('UsersRepository Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let repo: UsersRepository;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    repo = new UsersRepository(db);
  });

  beforeEach(async () => {
    await db.delete(schema.users);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('persists a user and finds it by id and case-insensitive trimmed email', async () => {
    const created = await repo.create({
      email: '  Admin@LinkGuard.Local  ',
      passwordHash: '$scrypt$ln=10,r=8,p=1$salt$hash',
    });

    expect(created).not.toBeNull();
    expect(created?.email).toBe('admin@linkguard.local');

    if (!created) {
      throw new Error('Expected created user');
    }

    const byId = await repo.findById(created.id);
    expect(byId).toEqual(created);

    const byEmail = await repo.findByEmail('ADMIN@LINKGUARD.LOCAL ');
    expect(byEmail).toEqual(created);

    expect(await repo.findByEmail('other@linkguard.local')).toBeNull();
  });

  it('returns null on duplicate email insert regardless of casing', async () => {
    const first = await repo.create({
      email: 'admin@linkguard.local',
      passwordHash: '$scrypt$ln=10,r=8,p=1$salt$hash1',
    });
    expect(first).not.toBeNull();

    const duplicate = await repo.create({
      email: 'Admin@LinkGuard.Local',
      passwordHash: '$scrypt$ln=10,r=8,p=1$salt$hash2',
    });
    expect(duplicate).toBeNull();
  });
});
