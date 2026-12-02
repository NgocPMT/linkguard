import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RefreshTokensRepository } from '../../src/auth/refresh-tokens.repository.js';
import * as schema from '../../src/db/schema.js';
import { UsersRepository } from '../../src/users/users.repository.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:55432/linkguard';

describe('RefreshTokensRepository Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let usersRepo: UsersRepository;
  let refreshTokensRepo: RefreshTokensRepository;
  let userId: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    usersRepo = new UsersRepository(db);
    refreshTokensRepo = new RefreshTokensRepository(db);
  });

  beforeEach(async () => {
    await db.delete(schema.refreshTokens);
    await db.delete(schema.users);

    const user = await usersRepo.create({
      email: `refresh-tokens-${randomUUID()}@linkguard.local`,
      passwordHash: '$scrypt$ln=10,r=8,p=1$salt$hash',
    });
    if (!user) {
      throw new Error('Expected test user to be created');
    }
    userId = user.id;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('persists a refresh token, finds it by hash, and cascades on user delete', async () => {
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const created = await refreshTokensRepo.create({
      userId,
      familyId,
      tokenHash: 'hash-1',
      expiresAt,
    });

    expect(created.userId).toBe(userId);
    expect(created.familyId).toBe(familyId);
    expect(created.tokenHash).toBe('hash-1');
    expect(created.revokedAt).toBeNull();
    expect(created.replacedById).toBeNull();

    expect(await refreshTokensRepo.findByTokenHash('hash-1')).toEqual(created);
    expect(await refreshTokensRepo.findByTokenHash('missing')).toBeNull();

    await db.delete(schema.users).where(eq(schema.users.id, userId));
    expect(await refreshTokensRepo.findByTokenHash('hash-1')).toBeNull();
  });

  it('atomically rotates an active token and rejects concurrent or repeated rotation', async () => {
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const nextExpiresAt = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);

    const initial = await refreshTokensRepo.create({
      userId,
      familyId,
      tokenHash: 'hash-initial',
      expiresAt,
    });

    const [firstAttempt, secondAttempt] = await Promise.all([
      refreshTokensRepo.rotate({
        currentTokenId: initial.id,
        userId,
        familyId,
        nextTokenHash: 'hash-rotated-a',
        nextExpiresAt,
      }),
      refreshTokensRepo.rotate({
        currentTokenId: initial.id,
        userId,
        familyId,
        nextTokenHash: 'hash-rotated-b',
        nextExpiresAt,
      }),
    ]);

    const successes = [firstAttempt, secondAttempt].filter(
      (result) => result !== null,
    );
    const failures = [firstAttempt, secondAttempt].filter(
      (result) => result === null,
    );

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);

    const replacement = successes[0];
    if (!replacement) {
      throw new Error('Expected one rotation to succeed');
    }

    const updatedInitial =
      await refreshTokensRepo.findByTokenHash('hash-initial');
    expect(updatedInitial?.revokedAt).not.toBeNull();
    expect(updatedInitial?.replacedById).toBe(replacement.id);
    expect(replacement.familyId).toBe(familyId);
    expect(replacement.revokedAt).toBeNull();
  });

  it('revokes all active tokens in a family without affecting other families', async () => {
    const familyA = randomUUID();
    const familyB = randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const tokenA1 = await refreshTokensRepo.create({
      userId,
      familyId: familyA,
      tokenHash: 'family-a-1',
      expiresAt,
    });
    const tokenA2 = await refreshTokensRepo.rotate({
      currentTokenId: tokenA1.id,
      userId,
      familyId: familyA,
      nextTokenHash: 'family-a-2',
      nextExpiresAt: expiresAt,
    });
    if (!tokenA2) {
      throw new Error('Expected tokenA2');
    }

    const tokenB1 = await refreshTokensRepo.create({
      userId,
      familyId: familyB,
      tokenHash: 'family-b-1',
      expiresAt,
    });

    const revokedCount = await refreshTokensRepo.revokeFamily(familyA);
    expect(revokedCount).toBe(1);

    const a2After = await refreshTokensRepo.findByTokenHash('family-a-2');
    const b1After = await refreshTokensRepo.findByTokenHash('family-b-1');
    expect(a2After?.revokedAt).not.toBeNull();
    expect(b1After?.revokedAt).toBeNull();
    expect(b1After?.id).toBe(tokenB1.id);
  });

  it('revokes a single token by hash and returns false when already revoked or missing', async () => {
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await refreshTokensRepo.create({
      userId,
      familyId,
      tokenHash: 'single-hash',
      expiresAt,
    });

    expect(await refreshTokensRepo.revokeByTokenHash('single-hash')).toBe(true);
    expect(await refreshTokensRepo.revokeByTokenHash('single-hash')).toBe(
      false,
    );
    expect(await refreshTokensRepo.revokeByTokenHash('unknown-hash')).toBe(
      false,
    );

    const after = await refreshTokensRepo.findByTokenHash('single-hash');
    expect(after?.revokedAt).not.toBeNull();
  });
});
