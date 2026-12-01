import { describe, expect, it } from 'vitest';
import { createLinkGuardClient } from './index.js';

describe('@linkguard/sdk', () => {
  it('configures fetch client with baseUrl and credentials: include for cookie auth', () => {
    const apiClient = createLinkGuardClient('https://links.example.com');
    const config = apiClient.getConfig();

    expect(config.baseUrl).toBe('https://links.example.com');
    expect(config.credentials).toBe('include');
  });
});
