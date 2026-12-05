import { createHash } from 'node:crypto';
import { JwtVerifier } from '@nestjs/authentication';
import { UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvConfig } from '../config/env.js';
import type { UserRecord, UsersRepository } from '../users/users.repository.js';
import { AuthService } from './auth.service.js';
import type { PasswordService } from './password.service.js';
import type {
  RefreshTokenRecord,
  RefreshTokensRepository,
} from './refresh-tokens.repository.js';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function makeEnv(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return {
    NODE_ENV: 'test',
    PORT: 3000,
    DATABASE_URL: 'postgresql://linkguard:pass@localhost:5432/linkguard',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'a'.repeat(32),
    JWT_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_SECONDS: 604800,
    ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
    ADMIN_EMAIL: 'admin@linkguard.local',
    ADMIN_PASSWORD: 'strong-password-123',
    TRUST_PROXY: false,
    COOKIE_SECURE: 'auto',
    PLAYWRIGHT_ENABLED: false,
    ALLOW_PRIVATE_NETWORKS: true,
    ...overrides,
  };
}

describe('AuthService', () => {
  const user: UserRecord = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'admin@linkguard.local',
    passwordHash: 'stored-hash',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  let findByEmail: ReturnType<typeof vi.fn>;
  let findById: ReturnType<typeof vi.fn>;
  let verifyPassword: ReturnType<typeof vi.fn>;
  let createRefreshToken: ReturnType<
    typeof vi.fn<RefreshTokensRepository['create']>
  >;
  let findByTokenHash: ReturnType<typeof vi.fn>;
  let rotateRefreshToken: ReturnType<
    typeof vi.fn<RefreshTokensRepository['rotate']>
  >;
  let revokeFamily: ReturnType<typeof vi.fn>;
  let revokeByTokenHash: ReturnType<typeof vi.fn>;
  let service: AuthService;
  let verifier: JwtVerifier;

  beforeEach(() => {
    findByEmail = vi.fn();
    findById = vi.fn();
    verifyPassword = vi.fn();
    createRefreshToken = vi.fn<RefreshTokensRepository['create']>();
    findByTokenHash = vi.fn();
    rotateRefreshToken = vi.fn<RefreshTokensRepository['rotate']>();
    revokeFamily = vi.fn();
    revokeByTokenHash = vi.fn();

    const usersRepo = {
      findByEmail,
      findById,
    } as unknown as UsersRepository;

    const passwordService = {
      verify: verifyPassword,
    } as unknown as PasswordService;

    const refreshTokensRepo = {
      create: createRefreshToken,
      findByTokenHash,
      rotate: rotateRefreshToken,
      revokeFamily,
      revokeByTokenHash,
    } as unknown as RefreshTokensRepository;

    const env = makeEnv();
    service = new AuthService(
      env,
      usersRepo,
      passwordService,
      refreshTokensRepo,
    );
    verifier = new JwtVerifier({ key: env.JWT_SECRET, algorithms: ['HS256'] });
  });

  describe('login', () => {
    it('verifies credentials, signs a 15m access JWT, and persists a hashed refresh token', async () => {
      findByEmail.mockResolvedValue(user);
      verifyPassword.mockResolvedValue(true);
      createRefreshToken.mockImplementation((input) =>
        Promise.resolve({
          id: '22222222-2222-4222-8222-222222222222',
          ...input,
          revokedAt: null,
          replacedById: null,
          createdAt: new Date(),
        }),
      );

      const before = Date.now();
      const result = await service.login(
        'admin@linkguard.local',
        'strong-password-123',
      );
      const after = Date.now();

      expect(result.user).toEqual({
        id: user.id,
        email: user.email,
      });
      expect(result.refreshToken).toMatch(/^[A-Za-z0-9_-]{32,}$/);

      const claims = await verifier.verify(result.accessToken);
      expect(claims.sub).toBe(user.id);
      expect(claims['email']).toBe(user.email);
      expect(Number(claims.exp) - Number(claims.iat)).toBe(900);

      expect(createRefreshToken).toHaveBeenCalledTimes(1);
      const createArg = createRefreshToken.mock.calls[0]?.[0];
      if (!createArg) {
        throw new Error('Expected createRefreshToken to be called');
      }
      expect(createArg.userId).toBe(user.id);
      expect(createArg.tokenHash).toBe(sha256(result.refreshToken));
      expect(createArg.expiresAt.getTime()).toBeGreaterThanOrEqual(
        before + 604800 * 1000,
      );
      expect(createArg.expiresAt.getTime()).toBeLessThanOrEqual(
        after + 604800 * 1000,
      );
    });

    it('runs password verification on missing email and throws UnauthorizedException', async () => {
      findByEmail.mockResolvedValue(null);
      verifyPassword.mockResolvedValue(false);

      await expect(
        service.login('missing@linkguard.local', 'password'),
      ).rejects.toThrow(UnauthorizedException);

      expect(verifyPassword).toHaveBeenCalledWith('password', null);
      expect(createRefreshToken).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException on wrong password', async () => {
      findByEmail.mockResolvedValue(user);
      verifyPassword.mockResolvedValue(false);

      await expect(
        service.login('admin@linkguard.local', 'wrong-password'),
      ).rejects.toThrow(UnauthorizedException);

      expect(createRefreshToken).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('rotates an active refresh token with a sliding 7-day expiration', async () => {
      const rawToken = 'active-raw-refresh-token';
      const existingRecord: RefreshTokenRecord = {
        id: '33333333-3333-4333-8333-333333333333',
        userId: user.id,
        familyId: '44444444-4444-4444-8444-444444444444',
        tokenHash: sha256(rawToken),
        expiresAt: new Date(Date.now() + 60 * 1000),
        revokedAt: null,
        replacedById: null,
        createdAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000),
      };

      findByTokenHash.mockResolvedValue(existingRecord);
      findById.mockResolvedValue(user);
      rotateRefreshToken.mockImplementation((input) =>
        Promise.resolve({
          id: '55555555-5555-4555-8555-555555555555',
          userId: input.userId,
          familyId: input.familyId,
          tokenHash: input.nextTokenHash,
          expiresAt: input.nextExpiresAt,
          revokedAt: null,
          replacedById: null,
          createdAt: new Date(),
        }),
      );

      const before = Date.now();
      const result = await service.refresh(rawToken);
      const after = Date.now();

      const claims = await verifier.verify(result.accessToken);
      expect(claims.sub).toBe(user.id);
      expect(result.refreshToken).not.toBe(rawToken);

      expect(rotateRefreshToken).toHaveBeenCalledTimes(1);
      const rotateArg = rotateRefreshToken.mock.calls[0]?.[0];
      if (!rotateArg) {
        throw new Error('Expected rotateRefreshToken to be called');
      }
      expect(rotateArg.currentTokenId).toBe(existingRecord.id);
      expect(rotateArg.familyId).toBe(existingRecord.familyId);
      expect(rotateArg.nextTokenHash).toBe(sha256(result.refreshToken));
      expect(rotateArg.nextExpiresAt.getTime()).toBeGreaterThanOrEqual(
        before + 604800 * 1000,
      );
      expect(rotateArg.nextExpiresAt.getTime()).toBeLessThanOrEqual(
        after + 604800 * 1000,
      );
    });

    it('rejects unknown or expired refresh tokens', async () => {
      findByTokenHash.mockResolvedValue(null);
      await expect(service.refresh('unknown-token')).rejects.toThrow(
        UnauthorizedException,
      );

      findByTokenHash.mockResolvedValue({
        id: '33333333-3333-4333-8333-333333333333',
        userId: user.id,
        familyId: '44444444-4444-4444-8444-444444444444',
        tokenHash: sha256('expired-token'),
        expiresAt: new Date(Date.now() - 1000),
        revokedAt: null,
        replacedById: null,
        createdAt: new Date(),
      });
      await expect(service.refresh('expired-token')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(rotateRefreshToken).not.toHaveBeenCalled();
    });

    it('revokes the active family when an already-rotated token is reused', async () => {
      const familyId = '44444444-4444-4444-8444-444444444444';
      findByTokenHash.mockResolvedValue({
        id: '33333333-3333-4333-8333-333333333333',
        userId: user.id,
        familyId,
        tokenHash: sha256('reused-token'),
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: new Date(Date.now() - 1000),
        replacedById: '66666666-6666-4666-8666-666666666666',
        createdAt: new Date(),
      });

      await expect(service.refresh('reused-token')).rejects.toThrow(
        UnauthorizedException,
      );

      expect(revokeFamily).toHaveBeenCalledWith(familyId);
      expect(rotateRefreshToken).not.toHaveBeenCalled();
    });

    it('revokes the family if concurrent rotation returns null', async () => {
      const familyId = '44444444-4444-4444-8444-444444444444';
      findByTokenHash.mockResolvedValue({
        id: '33333333-3333-4333-8333-333333333333',
        userId: user.id,
        familyId,
        tokenHash: sha256('racing-token'),
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        replacedById: null,
        createdAt: new Date(),
      });
      findById.mockResolvedValue(user);
      rotateRefreshToken.mockResolvedValue(null);

      await expect(service.refresh('racing-token')).rejects.toThrow(
        UnauthorizedException,
      );

      expect(revokeFamily).toHaveBeenCalledWith(familyId);
    });
  });

  describe('logout', () => {
    it('revokes hashed refresh token when provided and ignores empty input', async () => {
      await service.logout('token-to-revoke');
      expect(revokeByTokenHash).toHaveBeenCalledWith(sha256('token-to-revoke'));

      revokeByTokenHash.mockClear();
      await service.logout(undefined);
      expect(revokeByTokenHash).not.toHaveBeenCalled();
    });
  });

  describe('cookie options', () => {
    it('builds HttpOnly Lax cookie options with configured TTLs and secure flag', () => {
      expect(service.buildAccessCookieOptions(false)).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 900 * 1000,
        secure: false,
      });

      expect(service.buildRefreshCookieOptions(true)).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        path: '/api/auth',
        maxAge: 604800 * 1000,
        secure: true,
      });

      expect(service.buildClearAccessCookieOptions(true)).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: true,
      });

      expect(service.buildClearRefreshCookieOptions(false)).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        path: '/api/auth',
        secure: false,
      });
    });

    it('resolves cookie secure flag for true, false, and auto modes', () => {
      const alwaysSecure = new AuthService(
        makeEnv({ COOKIE_SECURE: 'true' }),
        {} as UsersRepository,
        {} as PasswordService,
        {} as RefreshTokensRepository,
      );
      expect(alwaysSecure.resolveCookieSecure(false)).toBe(true);

      const neverSecure = new AuthService(
        makeEnv({ COOKIE_SECURE: 'false' }),
        {} as UsersRepository,
        {} as PasswordService,
        {} as RefreshTokensRepository,
      );
      expect(neverSecure.resolveCookieSecure(true)).toBe(false);

      expect(service.resolveCookieSecure(true)).toBe(true);
      expect(service.resolveCookieSecure(false)).toBe(false);
    });
  });
});
