import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EnvConfig } from '../config/env.js';
import type { UserRecord, UsersRepository } from '../users/users.repository.js';
import { AdminBootstrapService } from './admin-bootstrap.service.js';
import type { PasswordService } from './password.service.js';

function makeConfig(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return {
    NODE_ENV: 'test',
    PORT: 3000,
    DATABASE_URL: 'postgresql://linkguard:linkguard@localhost:5432/linkguard',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'test-secret-at-least-32-characters-long',
    JWT_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_SECONDS: 604800,
    ENCRYPTION_KEY: '0'.repeat(64),
    ADMIN_EMAIL: 'admin@linkguard.local',
    ADMIN_PASSWORD: 'initial-password-123',
    TRUST_PROXY: false,
    COOKIE_SECURE: 'auto',
    PLAYWRIGHT_ENABLED: false,
    ALLOW_PRIVATE_NETWORKS: true,
    ...overrides,
  };
}

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'admin@linkguard.local',
    passwordHash: '$scrypt$ln=17,r=8,p=1$salt$hash',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('AdminBootstrapService', () => {
  const originalSkip = process.env.LINKGUARD_SKIP_BOOTSTRAP;

  afterEach(() => {
    if (originalSkip === undefined) {
      delete process.env.LINKGUARD_SKIP_BOOTSTRAP;
    } else {
      process.env.LINKGUARD_SKIP_BOOTSTRAP = originalSkip;
    }
  });

  it('seeds the admin user when absent', async () => {
    delete process.env.LINKGUARD_SKIP_BOOTSTRAP;
    const findByEmail = vi.fn().mockResolvedValue(null);
    const create = vi.fn().mockResolvedValue(makeUser());
    const hash = vi.fn().mockResolvedValue('hashed-admin-password');
    const usersRepository = {
      findByEmail,
      create,
    } as unknown as UsersRepository;
    const passwordService = { hash } as unknown as PasswordService;

    const service = new AdminBootstrapService(
      makeConfig(),
      usersRepository,
      passwordService,
    );

    await service.onModuleInit();

    expect(findByEmail).toHaveBeenCalledWith('admin@linkguard.local');
    expect(hash).toHaveBeenCalledWith('initial-password-123');
    expect(create).toHaveBeenCalledWith({
      email: 'admin@linkguard.local',
      passwordHash: 'hashed-admin-password',
    });
  });

  it('leaves existing admin user and password untouched across restarts', async () => {
    delete process.env.LINKGUARD_SKIP_BOOTSTRAP;
    const findByEmail = vi.fn().mockResolvedValue(makeUser());
    const create = vi.fn();
    const hash = vi.fn();
    const usersRepository = {
      findByEmail,
      create,
    } as unknown as UsersRepository;
    const passwordService = { hash } as unknown as PasswordService;

    const service = new AdminBootstrapService(
      makeConfig({ ADMIN_PASSWORD: 'new-env-password-999' }),
      usersRepository,
      passwordService,
    );

    await service.ensureAdminUser();

    expect(findByEmail).toHaveBeenCalledWith('admin@linkguard.local');
    expect(hash).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('skips database calls when LINKGUARD_SKIP_BOOTSTRAP is true', async () => {
    process.env.LINKGUARD_SKIP_BOOTSTRAP = 'true';
    const findByEmail = vi.fn();
    const create = vi.fn();
    const hash = vi.fn();
    const usersRepository = {
      findByEmail,
      create,
    } as unknown as UsersRepository;
    const passwordService = { hash } as unknown as PasswordService;

    const service = new AdminBootstrapService(
      makeConfig(),
      usersRepository,
      passwordService,
    );

    await service.onModuleInit();

    expect(findByEmail).not.toHaveBeenCalled();
    expect(hash).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
