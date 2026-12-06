import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { LinkGuardDb } from '../db/index.js';
import { notificationChannels, siteChannels } from '../db/schema.js';

export type NotificationChannelRecord =
  typeof notificationChannels.$inferSelect;
export type CreateNotificationChannelRecord =
  typeof notificationChannels.$inferInsert;
export type UpdateNotificationChannelRecord = Partial<
  Pick<
    NotificationChannelRecord,
    'name' | 'isEnabled' | 'encryptedConfig' | 'updatedAt'
  >
>;

@Injectable()
export class ChannelsRepository {
  constructor(@InjectDrizzle() private readonly db: LinkGuardDb) {}

  async create(
    input: CreateNotificationChannelRecord,
  ): Promise<NotificationChannelRecord> {
    const [channel] = await this.db
      .insert(notificationChannels)
      .values(input)
      .returning();
    if (!channel) {
      throw new Error('Failed to insert notification channel');
    }
    return channel;
  }

  async findAll(): Promise<NotificationChannelRecord[]> {
    return this.db
      .select()
      .from(notificationChannels)
      .orderBy(desc(notificationChannels.createdAt));
  }

  async findById(id: string): Promise<NotificationChannelRecord | null> {
    const [channel] = await this.db
      .select()
      .from(notificationChannels)
      .where(eq(notificationChannels.id, id))
      .limit(1);
    return channel ?? null;
  }

  async findExistingIds(ids: string[]): Promise<string[]> {
    if (ids.length === 0) {
      return [];
    }
    const rows = await this.db
      .select({ id: notificationChannels.id })
      .from(notificationChannels)
      .where(inArray(notificationChannels.id, ids));
    return rows.map((row) => row.id);
  }

  async update(
    id: string,
    input: UpdateNotificationChannelRecord,
  ): Promise<NotificationChannelRecord | null> {
    const [channel] = await this.db
      .update(notificationChannels)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(notificationChannels.id, id))
      .returning();
    return channel ?? null;
  }

  async delete(id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(notificationChannels)
      .where(eq(notificationChannels.id, id))
      .returning({ id: notificationChannels.id });
    return deleted.length > 0;
  }

  async findEnabledBySiteId(
    siteId: string,
  ): Promise<NotificationChannelRecord[]> {
    const rows = await this.db
      .select({ channel: notificationChannels })
      .from(siteChannels)
      .innerJoin(
        notificationChannels,
        eq(siteChannels.channelId, notificationChannels.id),
      )
      .where(
        and(
          eq(siteChannels.siteId, siteId),
          eq(notificationChannels.isEnabled, true),
        ),
      );
    return rows.map((row) => row.channel);
  }
}
