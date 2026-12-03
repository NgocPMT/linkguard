import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { zodToOpenApiSchema } from '../openapi/openapi.js';
import {
  type AuthTokensResponse,
  AuthTokensResponseSchema,
  type AuthUser,
  AuthUserSchema,
  type LoginInput,
  LoginSchema,
  type RefreshInput,
  type RefreshResponse,
  RefreshResponseSchema,
  RefreshSchema,
} from './auth.schemas.js';
import type { AuthenticatedRequest } from './auth.guard.js';
import {
  ACCESS_COOKIE_NAME,
  AuthService,
  REFRESH_COOKIE_NAME,
} from './auth.service.js';
import { assertSameOriginForCookieRequest } from './origin-check.js';
import { Public } from './public.decorator.js';

const OptionalRefreshSchema = RefreshSchema.optional();

function extractBearerToken(req: Request): string | undefined {
  const authorization = req.headers.authorization;
  if (!authorization || !authorization.startsWith('Bearer ')) {
    return undefined;
  }
  const token = authorization.slice('Bearer '.length).trim();
  return token.length > 0 ? token : undefined;
}

function extractRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[REFRESH_COOKIE_NAME];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(ENV_CONFIG) private readonly config: EnvConfig,
    private readonly authService: AuthService,
  ) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate administrator credentials' })
  @ApiBody({ schema: zodToOpenApiSchema(LoginSchema) })
  @ApiOkResponse({
    description: 'Authenticated session with access and refresh tokens',
    schema: zodToOpenApiSchema(AuthTokensResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid login payload' })
  @ApiUnauthorizedResponse({ description: 'Invalid email or password' })
  @ApiTooManyRequestsResponse({ description: 'Too many login attempts' })
  async login(
    @Body({ schema: LoginSchema }) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokensResponse> {
    const result = await this.authService.login(body.email, body.password);
    this.setAuthCookies(req, res, result.accessToken, result.refreshToken);
    return result;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token and issue new access token' })
  @ApiBody({
    required: false,
    schema: zodToOpenApiSchema(RefreshSchema),
  })
  @ApiOkResponse({
    description: 'New access and refresh tokens',
    schema: zodToOpenApiSchema(RefreshResponseSchema),
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, expired, revoked, or reused refresh token',
  })
  @ApiForbiddenResponse({
    description: 'Cross-origin cookie refresh rejected',
  })
  async refresh(
    @Body({ schema: OptionalRefreshSchema }) body: RefreshInput | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RefreshResponse> {
    const explicitToken = body?.refreshToken ?? extractBearerToken(req);
    const cookieToken = extractRefreshCookie(req);
    const usingCookie = !explicitToken && Boolean(cookieToken);

    if (usingCookie) {
      assertSameOriginForCookieRequest(req, this.config.CORS_ORIGIN);
    }

    const rawToken = explicitToken ?? cookieToken;
    if (!rawToken) {
      this.clearAuthCookies(req, res);
      throw new UnauthorizedException('Refresh token is required');
    }

    try {
      const result = await this.authService.refresh(rawToken);
      this.setAuthCookies(req, res, result.accessToken, result.refreshToken);
      return result;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        this.clearAuthCookies(req, res);
      }
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke refresh token and clear session cookies' })
  @ApiBody({
    required: false,
    schema: zodToOpenApiSchema(RefreshSchema),
  })
  @ApiNoContentResponse({ description: 'Session cleared' })
  async logout(
    @Body({ schema: OptionalRefreshSchema }) body: RefreshInput | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const rawToken = body?.refreshToken ?? extractRefreshCookie(req);
    await this.authService.logout(rawToken);
    this.clearAuthCookies(req, res);
  }

  @Get('me')
  @ApiBearerAuth('bearer')
  @ApiCookieAuth('lg_session')
  @ApiOperation({ summary: 'Get the currently authenticated administrator' })
  @ApiOkResponse({
    description: 'Authenticated administrator profile',
    schema: zodToOpenApiSchema(AuthUserSchema),
  })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  me(@Req() req: AuthenticatedRequest): AuthUser {
    return req.user;
  }

  private setAuthCookies(
    req: Request,
    res: Response,
    accessToken: string,
    refreshToken: string,
  ): void {
    const secure = this.authService.resolveCookieSecure(req.secure);
    res.cookie(
      ACCESS_COOKIE_NAME,
      accessToken,
      this.authService.buildAccessCookieOptions(secure),
    );
    res.cookie(
      REFRESH_COOKIE_NAME,
      refreshToken,
      this.authService.buildRefreshCookieOptions(secure),
    );
  }

  private clearAuthCookies(req: Request, res: Response): void {
    const secure = this.authService.resolveCookieSecure(req.secure);
    res.clearCookie(
      ACCESS_COOKIE_NAME,
      this.authService.buildClearAccessCookieOptions(secure),
    );
    res.clearCookie(
      REFRESH_COOKIE_NAME,
      this.authService.buildClearRefreshCookieOptions(secure),
    );
  }
}
