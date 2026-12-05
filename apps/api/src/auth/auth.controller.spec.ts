import { UnauthorizedException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpErrorFilter } from '../common/filters/http-error.filter.js';
import { AppValidationPipe } from '../common/pipes/app-validation.pipe.js';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { AuthController } from './auth.controller.js';
import {
  ACCESS_COOKIE_NAME,
  AuthService,
  REFRESH_COOKIE_NAME,
} from './auth.service.js';

function getSetCookies(
  headers: Record<string, string | string[] | undefined>,
): string[] {
  const value = headers['set-cookie'];
  if (!Array.isArray(value)) {
    throw new Error('Expected set-cookie header array');
  }
  return value;
}

function makeConfig(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return {
    NODE_ENV: 'test',
    PORT: 3000,
    DATABASE_URL: 'postgresql://linkguard:pass@localhost:5432/linkguard',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'a'.repeat(32),
    JWT_TTL_SECONDS: 900,
    REFRESH_TOKEN_TTL_SECONDS: 604800,
    ENCRYPTION_KEY: '0'.repeat(64),
    ADMIN_EMAIL: 'admin@linkguard.local',
    ADMIN_PASSWORD: 'strong-password-123',
    TRUST_PROXY: false,
    COOKIE_SECURE: 'auto',
    CORS_ORIGIN: 'https://app.example.com',
    PLAYWRIGHT_ENABLED: false,
    ALLOW_PRIVATE_NETWORKS: true,
    ...overrides,
  };
}

describe('AuthController', () => {
  let app: NestExpressApplication;
  let loginMock: ReturnType<typeof vi.fn<AuthService['login']>>;
  let refreshMock: ReturnType<typeof vi.fn<AuthService['refresh']>>;
  let logoutMock: ReturnType<typeof vi.fn<AuthService['logout']>>;

  beforeEach(async () => {
    loginMock = vi.fn<AuthService['login']>();
    refreshMock = vi.fn<AuthService['refresh']>();
    logoutMock = vi.fn<AuthService['logout']>().mockResolvedValue();

    const authServiceStub = {
      login: loginMock,
      refresh: refreshMock,
      logout: logoutMock,
      resolveCookieSecure: (isHttps: boolean) => isHttps,
      buildAccessCookieOptions: (secure: boolean) => ({
        httpOnly: true,
        sameSite: 'lax' as const,
        path: '/',
        maxAge: 900_000,
        secure,
      }),
      buildRefreshCookieOptions: (secure: boolean) => ({
        httpOnly: true,
        sameSite: 'lax' as const,
        path: '/api/auth',
        maxAge: 604_800_000,
        secure,
      }),
      buildClearAccessCookieOptions: (secure: boolean) => ({
        httpOnly: true,
        sameSite: 'lax' as const,
        path: '/',
        secure,
      }),
      buildClearRefreshCookieOptions: (secure: boolean) => ({
        httpOnly: true,
        sameSite: 'lax' as const,
        path: '/api/auth',
        secure,
      }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 5 }])],
      controllers: [AuthController],
      providers: [
        { provide: ENV_CONFIG, useValue: makeConfig() },
        { provide: AuthService, useValue: authServiceStub },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api');
    app.use(cookieParser());
    app.use(
      (
        req: { user?: { id: string; email: string } },
        _res: unknown,
        next: () => void,
      ) => {
        req.user = {
          id: '01950000-0000-7000-8000-000000000001',
          email: 'admin@example.com',
        };
        next();
      },
    );
    app.useGlobalPipes(new AppValidationPipe());
    app.useGlobalFilters(new HttpErrorFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /api/auth/login', () => {
    it('returns 400 VALIDATION_ERROR for invalid login payloads', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'not-an-email', password: '' })
        .expect(400);

      expect(response.body).toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    });

    it('returns 401 UNAUTHORIZED when credentials fail', async () => {
      loginMock.mockRejectedValue(
        new UnauthorizedException('Invalid email or password'),
      );

      const response = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'admin@linkguard.local', password: 'wrong' })
        .expect(401);

      expect(response.body).toMatchObject({
        code: 'UNAUTHORIZED',
      });
    });

    it('returns 200 with tokens and sets HttpOnly cookies on valid login', async () => {
      loginMock.mockResolvedValue({
        user: {
          id: '11111111-1111-4111-8111-111111111111',
          email: 'admin@linkguard.local',
        },
        accessToken: 'access-jwt-token',
        refreshToken: 'opaque-refresh-token',
      });

      const response = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          email: 'admin@linkguard.local',
          password: 'strong-password-123',
        })
        .expect(200);

      expect(response.body).toEqual({
        user: {
          id: '11111111-1111-4111-8111-111111111111',
          email: 'admin@linkguard.local',
        },
        accessToken: 'access-jwt-token',
        refreshToken: 'opaque-refresh-token',
      });

      const cookies = getSetCookies(response.headers);
      expect(
        cookies.some(
          (cookie) =>
            cookie.startsWith(`${ACCESS_COOKIE_NAME}=access-jwt-token`) &&
            cookie.includes('HttpOnly') &&
            cookie.includes('SameSite=Lax') &&
            cookie.includes('Path=/'),
        ),
      ).toBe(true);
      expect(
        cookies.some(
          (cookie) =>
            cookie.startsWith(`${REFRESH_COOKIE_NAME}=opaque-refresh-token`) &&
            cookie.includes('HttpOnly') &&
            cookie.includes('SameSite=Lax') &&
            cookie.includes('Path=/api/auth'),
        ),
      ).toBe(true);
    });

    it('returns 429 RATE_LIMITED on the 6th login request from the same IP', async () => {
      loginMock.mockRejectedValue(
        new UnauthorizedException('Invalid email or password'),
      );

      for (let i = 0; i < 5; i += 1) {
        await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({
            email: 'admin@example.com',
            password: 'wrong-password-123',
          })
          .expect(401);
      }

      const throttled = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({
          email: 'admin@example.com',
          password: 'wrong-password-123',
        })
        .expect(429);

      expect(throttled.body).toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
        path: '/api/auth/login',
      });
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('prefers body token over Bearer header and refresh cookie', async () => {
      refreshMock.mockResolvedValue({
        accessToken: 'next-access',
        refreshToken: 'next-refresh',
      });

      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .set('Authorization', 'Bearer bearer-refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=cookie-refresh`)
        .send({ refreshToken: 'body-refresh' })
        .expect(200)
        .expect({
          accessToken: 'next-access',
          refreshToken: 'next-refresh',
        });

      expect(refreshMock).toHaveBeenCalledWith('body-refresh');
    });

    it('uses Bearer header before refresh cookie when body is omitted', async () => {
      refreshMock.mockResolvedValue({
        accessToken: 'next-access',
        refreshToken: 'next-refresh',
      });

      await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .set('Authorization', 'Bearer bearer-refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=cookie-refresh`)
        .set('Origin', 'https://evil.example.com')
        .expect(200);

      expect(refreshMock).toHaveBeenCalledWith('bearer-refresh');
    });

    it('rejects cookie-authenticated refresh with mismatched Origin as 403', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=cookie-refresh`)
        .set('Origin', 'https://evil.example.com')
        .expect(403);

      expect(response.body).toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(refreshMock).not.toHaveBeenCalled();
    });

    it('rotates refresh cookie when Origin matches and updates cookies', async () => {
      refreshMock.mockResolvedValue({
        accessToken: 'next-access',
        refreshToken: 'next-refresh',
      });

      const response = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=cookie-refresh`)
        .set('Origin', 'https://app.example.com')
        .expect(200);

      expect(refreshMock).toHaveBeenCalledWith('cookie-refresh');
      const cookies = getSetCookies(response.headers);
      expect(
        cookies.some((cookie) =>
          cookie.startsWith(`${ACCESS_COOKIE_NAME}=next-access`),
        ),
      ).toBe(true);
      expect(
        cookies.some((cookie) =>
          cookie.startsWith(`${REFRESH_COOKIE_NAME}=next-refresh`),
        ),
      ).toBe(true);
    });

    it('clears both auth cookies and returns 401 when refresh fails or token is missing', async () => {
      refreshMock.mockRejectedValue(
        new UnauthorizedException('Invalid refresh token'),
      );

      const failedResponse = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .send({ refreshToken: 'bad-token' })
        .expect(401);

      expect(failedResponse.body).toMatchObject({
        code: 'UNAUTHORIZED',
      });
      const failedCookies = getSetCookies(failedResponse.headers);
      expect(
        failedCookies.some(
          (cookie) =>
            cookie.startsWith(`${ACCESS_COOKIE_NAME}=;`) &&
            cookie.includes('Path=/'),
        ),
      ).toBe(true);
      expect(
        failedCookies.some(
          (cookie) =>
            cookie.startsWith(`${REFRESH_COOKIE_NAME}=;`) &&
            cookie.includes('Path=/api/auth'),
        ),
      ).toBe(true);

      const missingResponse = await request(app.getHttpServer())
        .post('/api/auth/refresh')
        .expect(401);

      expect(missingResponse.body).toMatchObject({
        code: 'UNAUTHORIZED',
      });
      expect(Array.isArray(missingResponse.headers['set-cookie'])).toBe(true);
    });
  });

  describe('POST /api/auth/logout', () => {
    it('revokes token from body or cookie, clears both cookies, and returns 204', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/logout')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=cookie-refresh`)
        .expect(204);

      expect(logoutMock).toHaveBeenCalledWith('cookie-refresh');
      expect(response.text).toBe('');

      const cookies = getSetCookies(response.headers);
      expect(
        cookies.some(
          (cookie) =>
            cookie.startsWith(`${ACCESS_COOKIE_NAME}=;`) &&
            cookie.includes('Path=/'),
        ),
      ).toBe(true);
      expect(
        cookies.some(
          (cookie) =>
            cookie.startsWith(`${REFRESH_COOKIE_NAME}=;`) &&
            cookie.includes('Path=/api/auth'),
        ),
      ).toBe(true);
    });

    it('returns 204 and clears cookies even when no token or cookie is present', async () => {
      await request(app.getHttpServer()).post('/api/auth/logout').expect(204);
      expect(logoutMock).toHaveBeenCalledWith(undefined);
    });
  });

  describe('GET /api/auth/me', () => {
    it('returns 200 with the authenticated user id and email', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/auth/me')
        .expect(200);

      expect(response.body).toEqual({
        id: '01950000-0000-7000-8000-000000000001',
        email: 'admin@example.com',
      });
    });
  });
});
