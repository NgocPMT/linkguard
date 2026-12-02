import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { LinkGuardDb } from '../db/index.js';
import { users } from '../db/schema.js';

export type UserRecord = typeof users.$inferSelect;

export interface CreateUserInput {
  email: string;
  passwordHash: string;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

@Injectable()
export class UsersRepository {
  constructor(@InjectDrizzle() private readonly db: LinkGuardDb) {}

  async findByEmail(email: string): Promise<UserRecord | null> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, normalizeEmail(email)))
      .limit(1);

    return user ?? null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);

    return user ?? null;
  }

  async create(input: CreateUserInput): Promise<UserRecord | null> {
    const [user] = await this.db
      .insert(users)
      .values({
        email: normalizeEmail(input.email),
        passwordHash: input.passwordHash,
      })
      .onConflictDoNothing({ target: users.email })
      .returning();

    return user ?? null;
  }
}
