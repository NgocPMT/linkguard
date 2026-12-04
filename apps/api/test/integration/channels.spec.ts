import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChannelsRepository } from '../../src/channels/channels.repository.js';
import * as schema from '../../src/db/schema.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';

describe('ChannelsRepository Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let repo: ChannelsRepository;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    repo = new ChannelsRepository(db);
  });

  beforeEach(async () => {
    await db.delete(schema.notificationChannels);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates, lists, finds, updates, and deletes notification channels', async () => {
    const created = await repo.create({
      name: 'Ops Discord',
      type: 'discord',
      encryptedConfig: 'iv:tag:cipher',
      isEnabled: true,
    });

    expect(created.id).toBeTypeOf('string');
    expect(created.name).toBe('Ops Discord');
    expect(created.type).toBe('discord');
    expect(created.encryptedConfig).toBe('iv:tag:cipher');
    expect(created.isEnabled).toBe(true);

    const found = await repo.findById(created.id);
    expect(found).toEqual(created);
    expect(
      await repo.findById('00000000-0000-4000-8000-000000000000'),
    ).toBeNull();

    const second = await repo.create({
      name: 'Ops Slack',
      type: 'slack',
      encryptedConfig: 'iv2:tag2:cipher2',
      isEnabled: false,
    });

    const list = await repo.findAll();
    expect(list.map((item) => item.id)).toEqual([second.id, created.id]);

    const existing = await repo.findExistingIds([
      created.id,
      '00000000-0000-4000-8000-000000000000',
    ]);
    expect(existing).toEqual([created.id]);
    expect(await repo.findExistingIds([])).toEqual([]);

    const updated = await repo.update(created.id, {
      name: 'Ops Discord Renamed',
      isEnabled: false,
    });
    expect(updated?.name).toBe('Ops Discord Renamed');
    expect(updated?.isEnabled).toBe(false);
    expect(updated?.encryptedConfig).toBe('iv:tag:cipher');
    expect(
      await repo.update('00000000-0000-4000-8000-000000000000', {
        name: 'Missing',
      }),
    ).toBeNull();

    expect(await repo.delete(created.id)).toBe(true);
    expect(await repo.delete(created.id)).toBe(false);
    expect(await repo.findById(created.id)).toBeNull();
  });
});
