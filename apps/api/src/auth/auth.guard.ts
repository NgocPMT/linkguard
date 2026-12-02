import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type JwtClaims, JwtVerifier } from '@nestjs/authentication';
import type { Request } from 'express';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { UsersRepository } from '../users/users.repository.js';
import type { AuthUser } from './auth.schemas.js';
import { ACCESS_COOKIE_NAME } from './auth.service.js';
import { assertSameOriginForCookieRequest } from './origin-check.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface AuthenticatedRequest extends Request {
  user: AuthUser;
}

function extractBearerToken(req: Request): string | undefined {
  const authorization = req.headers.authorization;
  if (!authorization || !authorization.startsWith('Bearer ')) {
    return undefined;
  }
  const token = authorization.slice('Bearer '.length).trim();
  return token.length > 0 ? token : undefined;
}

function extractAccessCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[ACCESS_COOKIE_NAME];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly jwtVerifier: JwtVerifier;

  constructor(
    private readonly reflector: Reflector,
    @Inject(ENV_CONFIG) private readonly config: EnvConfig,
    private readonly usersRepository: UsersRepository,
  ) {
    this.jwtVerifier = new JwtVerifier({
      key: this.config.JWT_SECRET,
      algorithms: ['HS256'],
    });
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    const bearerToken = extractBearerToken(req);
    const cookieToken = extractAccessCookie(req);
    const rawToken = bearerToken ?? cookieToken;

    if (!rawToken) {
      throw new UnauthorizedException('Authentication required');
    }

    if (
      !bearerToken &&
      cookieToken &&
      MUTATION_METHODS.has(req.method.toUpperCase())
    ) {
      assertSameOriginForCookieRequest(req, this.config.CORS_ORIGIN);
    }

    let claims: JwtClaims;
    try {
      claims = await this.jwtVerifier.verify(rawToken);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (typeof claims.sub !== 'string' || claims.sub.length === 0) {
      throw new UnauthorizedException('Invalid access token subject');
    }

    const user = await this.usersRepository.findById(claims.sub);
    if (!user) {
      throw new UnauthorizedException('User account no longer exists');
    }

    (req as AuthenticatedRequest).user = {
      id: user.id,
      email: user.email,
    };

    return true;
  }
}
