import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.js';

const validEnv = {
  DATABASE_URL: 'postgresql://linkguard:pass@localhost:5432/linkguard',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'a'.repeat(32),
  ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
  ADMIN_EMAIL: 'admin@linkguard.local',
  ADMIN_PASSWORD: 'strong-password-123',
};

describe('validateEnv', () => {
  it('parses valid environment variables and applies defaults', () => {
    const parsed = validateEnv(validEnv);

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.PORT).toBe(3000);
    expect(parsed.JWT_TTL_SECONDS).toBe(900);
    expect(parsed.REFRESH_TOKEN_TTL_SECONDS).toBe(604800);
    expect(parsed.TRUST_PROXY).toBe(false);
    expect(parsed.COOKIE_SECURE).toBe('auto');
    expect(parsed.PLAYWRIGHT_ENABLED).toBe(false);
    expect(parsed.ALLOW_PRIVATE_NETWORKS).toBe(true);
  });

  it('coerces boolean flags and numeric strings', () => {
    const parsed = validateEnv({
      ...validEnv,
      NODE_ENV: 'production',
      PORT: '4000',
      JWT_TTL_SECONDS: '3600',
      REFRESH_TOKEN_TTL_SECONDS: '86400',
      TRUST_PROXY: 'true',
      COOKIE_SECURE: 'true',
      CORS_ORIGIN: 'https://links.example.com',
      PLAYWRIGHT_ENABLED: 'true',
      ALLOW_PRIVATE_NETWORKS: 'false',
    });

    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.PORT).toBe(4000);
    expect(parsed.JWT_TTL_SECONDS).toBe(3600);
    expect(parsed.REFRESH_TOKEN_TTL_SECONDS).toBe(86400);
    expect(parsed.TRUST_PROXY).toBe(true);
    expect(parsed.COOKIE_SECURE).toBe('true');
    expect(parsed.CORS_ORIGIN).toBe('https://links.example.com');
    expect(parsed.PLAYWRIGHT_ENABLED).toBe(true);
    expect(parsed.ALLOW_PRIVATE_NETWORKS).toBe(false);
  });

  it('rejects missing required variables', () => {
    expect(() => validateEnv({})).toThrow();
  });

  it('rejects JWT_SECRET shorter than 32 characters', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        JWT_SECRET: 'short',
      }),
    ).toThrow();
  });

  it('rejects ENCRYPTION_KEY that is not 64 hex characters', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        ENCRYPTION_KEY: 'not-64-hex',
      }),
    ).toThrow();
  });

  it('rejects invalid ADMIN_EMAIL or short ADMIN_PASSWORD', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        ADMIN_EMAIL: 'not-an-email',
      }),
    ).toThrow();

    expect(() =>
      validateEnv({
        ...validEnv,
        ADMIN_PASSWORD: 'short',
      }),
    ).toThrow();
  });
});
