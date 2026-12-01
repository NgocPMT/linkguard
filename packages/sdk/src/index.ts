import { createClient, createConfig } from './generated/client/index.js';
import type { Client } from './generated/client/index.js';
import type { ClientOptions } from './generated/types.gen.js';

export * from './generated/index.js';
export { client } from './generated/client.gen.js';
export type { Client } from './generated/client/index.js';

/**
 * Creates a typed LinkGuard API fetch client configured for cookie-based auth.
 */
export function createLinkGuardClient(baseUrl = ''): Client {
  return createClient(
    createConfig<ClientOptions>({
      baseUrl,
      credentials: 'include',
    }),
  );
}
