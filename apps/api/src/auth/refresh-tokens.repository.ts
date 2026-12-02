import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull } from 'drizzle-orm';
import type { LinkGuardDb } from '../db/index.js';
import { refreshTokens } from '../db/schema.js';

export type RefreshTokenRecord = typeof refreshTokens.$inferSelect;

export interface CreateRefreshTokenInput {
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface RotateRefreshTokenInput {
  currentTokenId: string;
  userId: string;
  familyId: string;
  nextTokenHash: string;
  nextExpiresAt: Date;
  now?: Date;
}

/** Persists and atomically rotates opaque refresh tokens in PostgreSQL. */
@Injectable()
export class RefreshTokensRepository {
  constructor(@InjectDrizzle() private readonly db: LinkGuardDb) {}

  async create(input: CreateRefreshTokenInput): Promise<RefreshTokenRecord> {
    const [created] = await this.db
      .insert(refreshTokens)
      .values({
        userId: input.userId,
        familyId: input.familyId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create refresh token record');
    }

    return created;
  }

  async findByTokenHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const [token] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    return token ?? null;
  }

  /**
   * Atomically revokes an active refresh token and issues its replacement in the same family.
   * Returns null if the token was already revoked or does not exist.
   */
  async rotate(
    input: RotateRefreshTokenInput,
  ): Promise<RefreshTokenRecord | null> {
    const now = input.now ?? new Date();

    return this.db.transaction(async (tx) => {
      // Updating with `revokedAt IS NULL` acquires a row lock so concurrent rotations cannot both succeed.
      const [revoked] = await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(
          and(
            eq(refreshTokens.id, input.currentTokenId),
            isNull(refreshTokens.revokedAt),
          ),
        )
        .returning({ id: refreshTokens.id });

      if (!revoked) {
        return null;
      }

      const [next] = await tx
        .insert(refreshTokens)
        .values({
          userId: input.userId,
          familyId: input.familyId,
          tokenHash: input.nextTokenHash,
          expiresAt: input.nextExpiresAt,
        })
        .returning();

      if (!next) {
        throw new Error('Failed to insert rotated refresh token');
      }

      await tx
        .update(refreshTokens)
        .set({ replacedById: next.id })
        .where(eq(refreshTokens.id, input.currentTokenId));

      return next;
    });
  }

  async revokeFamily(
    familyId: string,
    now: Date = new Date(),
  ): Promise<number> {
    const updated = await this.db
      .update(refreshTokens)
      .set({ revokedAt: now })
      .where(
        and(
          eq(refreshTokens.familyId, familyId),
          isNull(refreshTokens.revokedAt),
        ),
      )
      .returning({ id: refreshTokens.id });

    return updated.length;
  }

  async revokeByTokenHash(
    tokenHash: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    const updated = await this.db
      .update(refreshTokens)
      .set({ revokedAt: now })
      .where(
        and(
          eq(refreshTokens.tokenHash, tokenHash),
          isNull(refreshTokens.revokedAt),
        ),
      )
      .returning({ id: refreshTokens.id });

    return updated.length > 0;
  }
}
