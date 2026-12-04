import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { desc, eq } from 'drizzle-orm';
import type { LinkGuardDb } from '../db/index.js';
import { sites } from '../db/schema.js';

export type SiteRecord = typeof sites.$inferSelect;
export type CreateSiteRecord = typeof sites.$inferInsert;

@Injectable()
export class SitesRepository {
  constructor(@InjectDrizzle() private readonly db: LinkGuardDb) {}

  async create(input: CreateSiteRecord): Promise<SiteRecord> {
    const [site] = await this.db.insert(sites).values(input).returning();
    if (!site) {
      throw new Error('Failed to insert site');
    }
    return site;
  }

  async findAll(): Promise<SiteRecord[]> {
    return this.db.select().from(sites).orderBy(desc(sites.createdAt));
  }

  async findById(id: string): Promise<SiteRecord | null> {
    const [site] = await this.db
      .select()
      .from(sites)
      .where(eq(sites.id, id))
      .limit(1);
    return site ?? null;
  }
}
