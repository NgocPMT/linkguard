import path from 'node:path';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://linkguard:linkguard_dev_password@localhost:5432/linkguard';

describe('PostgreSQL Drizzle Schema Integration', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle'),
    });
  });

  beforeEach(async () => {
    await db.delete(schema.sites);
    await db.delete(schema.notificationChannels);
    await db.delete(schema.users);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('enforces one active crawl run per site via partial unique index', async () => {
    const [site] = await db
      .insert(schema.sites)
      .values({
        name: 'Example Docs',
        startUrl: 'https://docs.example.com/',
      })
      .returning();

    if (!site) {
      throw new Error('Expected site to be inserted');
    }

    const [firstRun] = await db
      .insert(schema.crawlRuns)
      .values({
        siteId: site.id,
        trigger: 'manual',
        status: 'queued',
      })
      .returning();

    if (!firstRun) {
      throw new Error('Expected first crawl run to be inserted');
    }

    await expect(
      db.insert(schema.crawlRuns).values({
        siteId: site.id,
        trigger: 'scheduled',
        status: 'running',
      }),
    ).rejects.toThrow();

    await db
      .update(schema.crawlRuns)
      .set({ status: 'completed' })
      .where(eq(schema.crawlRuns.id, firstRun.id));

    const [secondRun] = await db
      .insert(schema.crawlRuns)
      .values({
        siteId: site.id,
        trigger: 'manual',
        status: 'queued',
      })
      .returning();

    expect(secondRun?.status).toBe('queued');
  });

  it('enforces node/edge unique constraints and cascades deletes from site', async () => {
    const [site] = await db
      .insert(schema.sites)
      .values({
        name: 'Cascade Site',
        startUrl: 'https://cascade.example.com/',
      })
      .returning();

    if (!site) {
      throw new Error('Expected site to be inserted');
    }

    const [run] = await db
      .insert(schema.crawlRuns)
      .values({
        siteId: site.id,
        trigger: 'manual',
        status: 'running',
      })
      .returning();

    if (!run) {
      throw new Error('Expected crawl run to be inserted');
    }

    const [rootNode] = await db
      .insert(schema.crawlNodes)
      .values({
        crawlRunId: run.id,
        url: 'https://cascade.example.com/',
        isInternal: true,
        depth: 0,
        statusCode: 200,
        healthStatus: 'healthy',
      })
      .returning();

    const [brokenNode] = await db
      .insert(schema.crawlNodes)
      .values({
        crawlRunId: run.id,
        url: 'https://cascade.example.com/missing',
        isInternal: true,
        depth: 1,
        statusCode: 404,
        healthStatus: 'broken',
        errorReason: 'HTTP_404',
      })
      .returning();

    if (!rootNode || !brokenNode) {
      throw new Error('Expected nodes to be inserted');
    }

    await expect(
      db.insert(schema.crawlNodes).values({
        crawlRunId: run.id,
        url: 'https://cascade.example.com/',
        isInternal: true,
        depth: 0,
        healthStatus: 'healthy',
      }),
    ).rejects.toThrow();

    await db.insert(schema.crawlEdges).values({
      crawlRunId: run.id,
      sourceNodeId: rootNode.id,
      targetNodeId: brokenNode.id,
      anchorText: 'Broken Link',
    });

    await db.delete(schema.sites).where(eq(schema.sites.id, site.id));

    const remainingRuns = await db.select().from(schema.crawlRuns);
    const remainingNodes = await db.select().from(schema.crawlNodes);
    const remainingEdges = await db.select().from(schema.crawlEdges);

    expect(remainingRuns).toHaveLength(0);
    expect(remainingNodes).toHaveLength(0);
    expect(remainingEdges).toHaveLength(0);
  });
});
