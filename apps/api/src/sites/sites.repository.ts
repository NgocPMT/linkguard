import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { desc, eq } from 'drizzle-orm';
import type { LinkGuardDb } from '../db/index.js';
import { siteChannels, sites } from '../db/schema.js';

export type SiteRecord = typeof sites.$inferSelect;
export type CreateSiteRecord = typeof sites.$inferInsert;
export type UpdateSiteRecord = Partial<
  Omit<CreateSiteRecord, 'id' | 'createdAt' | 'updatedAt'>
>;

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

  async update(
    id: string,
    input: UpdateSiteRecord,
  ): Promise<SiteRecord | null> {
    const [site] = await this.db
      .update(sites)
      .set({
        ...input,
        updatedAt: new Date(),
      })
      .where(eq(sites.id, id))
      .returning();
    return site ?? null;
  }

  async delete(id: string): Promise<SiteRecord | null> {
    const [site] = await this.db
      .delete(sites)
      .where(eq(sites.id, id))
      .returning();
    return site ?? null;
  }

  async findChannelIdsBySiteId(siteId: string): Promise<string[]> {
    const rows = await this.db
      .select({ channelId: siteChannels.channelId })
      .from(siteChannels)
      .where(eq(siteChannels.siteId, siteId));
    return rows.map((row) => row.channelId);
  }

  async replaceChannels(siteId: string, channelIds: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(siteChannels).where(eq(siteChannels.siteId, siteId));
      if (channelIds.length > 0) {
        await tx
          .insert(siteChannels)
          .values(channelIds.map((channelId) => ({ siteId, channelId })));
      }
    });
  }
}
