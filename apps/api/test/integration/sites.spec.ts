import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';
import { SitesRepository } from '../../src/sites/sites.repository.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';

describe('SitesRepository Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let repo: SitesRepository;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
    repo = new SitesRepository(db);
  });

  beforeEach(async () => {
    await db.delete(schema.sites);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates a site with schema defaults and explicit fields', async () => {
    const created = await repo.create({
      name: 'Docs Site',
      startUrl: 'https://docs.example.com/',
    });

    expect(created.id).toBeTypeOf('string');
    expect(created.name).toBe('Docs Site');
    expect(created.startUrl).toBe('https://docs.example.com/');
    expect(created.fetcherType).toBe('http');
    expect(created.cronExpression).toBeNull();
    expect(created.timezone).toBe('UTC');
    expect(created.maxDepth).toBe(3);
    expect(created.maxPages).toBe(200);
    expect(created.concurrency).toBe(5);
    expect(created.requestTimeoutMs).toBe(10000);
    expect(created.respectRobotsTxt).toBe(true);
    expect(created.retentionCount).toBe(10);
    expect(created.isActive).toBe(true);
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);
  });

  it('lists all sites ordered by createdAt descending', async () => {
    const first = await repo.create({
      name: 'First Site',
      startUrl: 'https://first.example.com/',
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await repo.create({
      name: 'Second Site',
      startUrl: 'https://second.example.com/',
      fetcherType: 'playwright',
      cronExpression: '0 2 * * *',
      timezone: 'America/New_York',
      maxDepth: 5,
      maxPages: 500,
      concurrency: 8,
      requestTimeoutMs: 15000,
      respectRobotsTxt: false,
      retentionCount: 20,
      isActive: false,
    });

    const listed = await repo.findAll();
    expect(listed.map((s) => s.id)).toEqual([second.id, first.id]);
    expect(listed[0]?.fetcherType).toBe('playwright');
    expect(listed[0]?.cronExpression).toBe('0 2 * * *');
    expect(listed[0]?.timezone).toBe('America/New_York');
  });

  it('finds a site by id or returns null when missing', async () => {
    const created = await repo.create({
      name: 'Target Site',
      startUrl: 'https://target.example.com/',
    });

    const found = await repo.findById(created.id);
    expect(found).toEqual(created);

    const missing = await repo.findById('00000000-0000-4000-8000-000000000000');
    expect(missing).toBeNull();
  });
});
