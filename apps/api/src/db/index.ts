import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema.js';

export type LinkGuardDb = NodePgDatabase<typeof schema>;
export * as dbSchema from './schema.js';
