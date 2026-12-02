import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { JwtSigner } from '@nestjs/authentication';
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { CookieOptions } from 'express';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { UsersRepository } from '../users/users.repository.js';
import type { AuthTokensResponse, RefreshResponse } from './auth.schemas.js';
import { PasswordService } from './password.service.js';
import { RefreshTokensRepository } from './refresh-tokens.repository.js';

export const ACCESS_COOKIE_NAME = 'lg_access';
export const REFRESH_COOKIE_NAME = 'lg_refresh';

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Handles credential verification, access JWT issuance, and refresh token rotation. */
@Injectable()
export class AuthService {
  private readonly jwtSigner: JwtSigner;

  constructor(
    @Inject(ENV_CONFIG) private readonly config: EnvConfig,
    private readonly usersRepository: UsersRepository,
    private readonly passwordService: PasswordService,
    private readonly refreshTokensRepository: RefreshTokensRepository,
  ) {
    this.jwtSigner = new JwtSigner({
      key: this.config.JWT_SECRET,
      alg: 'HS256',
      ttl: this.config.JWT_TTL_SECONDS * 1000,
    });
  }

  async login(email: string, password: string): Promise<AuthTokensResponse> {
    const user = await this.usersRepository.findByEmail(email);
    const isValid = await this.passwordService.verify(
      password,
      user?.passwordHash ?? null,
    );

    if (!user || !isValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const rawRefreshToken = generateRefreshToken();
    const expiresAt = new Date(
      Date.now() + this.config.REFRESH_TOKEN_TTL_SECONDS * 1000,
    );

    await this.refreshTokensRepository.create({
      userId: user.id,
      familyId: randomUUID(),
      tokenHash: hashToken(rawRefreshToken),
      expiresAt,
    });

    return {
      user: {
        id: user.id,
        email: user.email,
      },
      accessToken: this.signAccessToken(user.id, user.email),
      refreshToken: rawRefreshToken,
    };
  }

  async refresh(rawToken: string): Promise<RefreshResponse> {
    const existing = await this.refreshTokensRepository.findByTokenHash(
      hashToken(rawToken),
    );

    if (!existing) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (existing.revokedAt !== null) {
      if (existing.replacedById !== null) {
        await this.refreshTokensRepository.revokeFamily(existing.familyId);
      }
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh token has expired');
    }

    const user = await this.usersRepository.findById(existing.userId);
    if (!user) {
      throw new UnauthorizedException('User account no longer exists');
    }

    const nextRawToken = generateRefreshToken();
    const now = new Date();
    const nextExpiresAt = new Date(
      now.getTime() + this.config.REFRESH_TOKEN_TTL_SECONDS * 1000,
    );

    const rotated = await this.refreshTokensRepository.rotate({
      currentTokenId: existing.id,
      userId: user.id,
      familyId: existing.familyId,
      nextTokenHash: hashToken(nextRawToken),
      nextExpiresAt,
      now,
    });

    if (!rotated) {
      await this.refreshTokensRepository.revokeFamily(existing.familyId);
      throw new UnauthorizedException('Refresh token has already been used');
    }

    return {
      accessToken: this.signAccessToken(user.id, user.email),
      refreshToken: nextRawToken,
    };
  }

  async logout(rawToken?: string): Promise<void> {
    if (!rawToken) {
      return;
    }

    await this.refreshTokensRepository.revokeByTokenHash(hashToken(rawToken));
  }

  resolveCookieSecure(requestIsHttps: boolean): boolean {
    if (this.config.COOKIE_SECURE === 'true') {
      return true;
    }
    if (this.config.COOKIE_SECURE === 'false') {
      return false;
    }
    return requestIsHttps;
  }

  buildAccessCookieOptions(secure: boolean): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: this.config.JWT_TTL_SECONDS * 1000,
      secure,
    };
  }

  buildRefreshCookieOptions(secure: boolean): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: this.config.REFRESH_TOKEN_TTL_SECONDS * 1000,
      secure,
    };
  }

  buildClearAccessCookieOptions(secure: boolean): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure,
    };
  }

  buildClearRefreshCookieOptions(secure: boolean): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      path: '/api/auth',
      secure,
    };
  }

  private signAccessToken(userId: string, email: string): string {
    return this.jwtSigner.sign({
      sub: userId,
      email,
    });
  }
}
