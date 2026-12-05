import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtSigner } from '@nestjs/authentication';
import { describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import type { EnvConfig } from '../config/env.js';
import type { UsersRepository } from '../users/users.repository.js';
import { AuthGuard } from './auth.guard.js';
import { ACCESS_COOKIE_NAME } from './auth.service.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

const TEST_SECRET = 'test-jwt-secret-that-is-at-least-32-chars!';

const mockConfig: EnvConfig = {
  NODE_ENV: 'test',
  PORT: 3001,
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: TEST_SECRET,
  JWT_TTL_SECONDS: 900,
  REFRESH_TOKEN_TTL_SECONDS: 604800,
  ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
  TRUST_PROXY: false,
  COOKIE_SECURE: 'auto',
  PLAYWRIGHT_ENABLED: false,
  ALLOW_PRIVATE_NETWORKS: true,
  ADMIN_EMAIL: 'admin@example.com',
  ADMIN_PASSWORD: 'correcthorsebatterystaple',
};

const activeUser = {
  id: '01950000-0000-7000-8000-000000000001',
  email: 'admin@example.com',
  passwordHash: 'hashed',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

async function signTestJwt(sub?: string): Promise<string> {
  const signer = new JwtSigner({
    key: TEST_SECRET,
    ttl: 60_000,
  });
  return signer.sign(sub ? { sub } : {});
}

function createMockContext(options: {
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
  method?: string;
  isPublic?: boolean;
}): {
  context: ExecutionContext;
  request: Request & { user?: { id: string; email: string } };
} {
  const headers = options.headers ?? {};
  const request = {
    method: options.method ?? 'GET',
    headers,
    cookies: options.cookies ?? {},
    get(name: string): string | undefined {
      return headers[name.toLowerCase()];
    },
  } as unknown as Request & { user?: { id: string; email: string } };

  const handler = () => {};
  const controllerClass = class TestController {};

  if (options.isPublic) {
    Reflect.defineMetadata(IS_PUBLIC_KEY, true, handler);
  }

  const context = {
    getHandler: () => handler,
    getClass: () => controllerClass,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return { context, request };
}

describe('AuthGuard', () => {
  const findById = vi.fn<UsersRepository['findById']>();
  const mockUsersRepo = { findById } as unknown as UsersRepository;

  it('allows @Public() routes without checking tokens or database', async () => {
    findById.mockReset();
    const guard = new AuthGuard(new Reflector(), mockConfig, mockUsersRepo);
    const { context } = createMockContext({ isPublic: true });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(findById).not.toHaveBeenCalled();
  });

  it('authenticates via Bearer token and attaches user to request', async () => {
    findById.mockResolvedValue(activeUser);
    const token = await signTestJwt(activeUser.id);
    const guard = new AuthGuard(new Reflector(), mockConfig, mockUsersRepo);
    const { context, request } = createMockContext({
      headers: { authorization: `Bearer ${token}` },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(findById).toHaveBeenCalledWith(activeUser.id);
    expect(request.user).toEqual({
      id: activeUser.id,
      email: activeUser.email,
    });
  });

  it('falls back to lg_access cookie when Authorization header is absent', async () => {
    findById.mockResolvedValue(activeUser);
    const token = await signTestJwt(activeUser.id);
    const guard = new AuthGuard(new Reflector(), mockConfig, mockUsersRepo);
    const { context, request } = createMockContext({
      cookies: { [ACCESS_COOKIE_NAME]: token },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({
      id: activeUser.id,
      email: activeUser.email,
    });
  });

  it('prefers valid Bearer token even when lg_access cookie is invalid', async () => {
    findById.mockResolvedValue(activeUser);
    const token = await signTestJwt(activeUser.id);
    const guard = new AuthGuard(new Reflector(), mockConfig, mockUsersRepo);
    const { context, request } = createMockContext({
      headers: { authorization: `Bearer ${token}` },
      cookies: { [ACCESS_COOKIE_NAME]: 'stale.invalid.cookie' },
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({
      id: activeUser.id,
      email: activeUser.email,
    });
  });

  it('does not fall back to cookie when Bearer token is invalid', async () => {
    findById.mockResolvedValue(activeUser);
    const validCookie = await signTestJwt(activeUser.id);
    const guard = new AuthGuard(new Reflector(), mockConfig, mockUsersRepo);
    const { context } = createMockContext({
      headers: { authorization: 'Bearer invalid.jwt.token' },
      cookies: { [ACCESS_COOKIE_NAME]: validCookie },
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws UnauthorizedException when neither Bearer nor cookie is present', async () => {
    const guard = new AuthGuard(new Reflector(), mockConfig, mockUsersRepo);
    const { context } = createMockContext({});

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws UnauthorizedException when JWT is expired', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(Date.now() - 120_000));
      const expired = await signTestJwt(activeUser.id);
      vi.setSystemTime(new Date(Date.now() + 120_000));

      const guard = new AuthGuard(new Reflector(), mockConfig, mockUsersRepo);
      const { context } = createMockContext({
        headers: { authorization: `Bearer ${expired}` },
      });

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('throws UnauthorizedException when JWT has no sub or user no longer exists', async () => {
    findById.mockResolvedValue(null);
    const missingUserToken = await signTestJwt(activeUser.id);
    const guard = new AuthGuard(new Reflector(), mockConfig, mockUsersRepo);
    const { context: ctx1 } = createMockContext({
      headers: { authorization: `Bearer ${missingUserToken}` },
    });
    await expect(guard.canActivate(ctx1)).rejects.toThrow(
      UnauthorizedException,
    );

    const noSubToken = await signTestJwt(undefined);
    const { context: ctx2 } = createMockContext({
      headers: { authorization: `Bearer ${noSubToken}` },
    });
    await expect(guard.canActivate(ctx2)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects cookie-authenticated mutations with mismatched Origin or Referer', async () => {
    findById.mockResolvedValue(activeUser);
    const token = await signTestJwt(activeUser.id);
    const guard = new AuthGuard(
      new Reflector(),
      { ...mockConfig, CORS_ORIGIN: 'https://app.example.com' },
      mockUsersRepo,
    );

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const { context: crossOrigin } = createMockContext({
        method,
        cookies: { [ACCESS_COOKIE_NAME]: token },
        headers: {
          host: 'api.example.com',
          origin: 'https://evil.example.com',
        },
      });
      await expect(guard.canActivate(crossOrigin)).rejects.toThrow(
        ForbiddenException,
      );

      const { context: crossReferer } = createMockContext({
        method,
        cookies: { [ACCESS_COOKIE_NAME]: token },
        headers: {
          host: 'api.example.com',
          referer: 'https://evil.example.com/attack',
        },
      });
      await expect(guard.canActivate(crossReferer)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it('allows cookie-authenticated mutations with matching Origin and GET without Origin', async () => {
    findById.mockResolvedValue(activeUser);
    const token = await signTestJwt(activeUser.id);
    const guard = new AuthGuard(
      new Reflector(),
      { ...mockConfig, CORS_ORIGIN: 'https://app.example.com' },
      mockUsersRepo,
    );

    const { context: postCtx } = createMockContext({
      method: 'POST',
      cookies: { [ACCESS_COOKIE_NAME]: token },
      headers: {
        host: 'api.example.com',
        origin: 'https://app.example.com',
      },
    });
    await expect(guard.canActivate(postCtx)).resolves.toBe(true);

    const { context: getCtx } = createMockContext({
      method: 'GET',
      cookies: { [ACCESS_COOKIE_NAME]: token },
      headers: { host: 'api.example.com' },
    });
    await expect(guard.canActivate(getCtx)).resolves.toBe(true);
  });

  it('allows Bearer-authenticated mutations without Origin or Referer', async () => {
    findById.mockResolvedValue(activeUser);
    const token = await signTestJwt(activeUser.id);
    const guard = new AuthGuard(
      new Reflector(),
      { ...mockConfig, CORS_ORIGIN: 'https://app.example.com' },
      mockUsersRepo,
    );

    const { context } = createMockContext({
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        host: 'api.example.com',
      },
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
