import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';

function parseOrigin(headerValue: string): string | null {
  try {
    return new URL(headerValue).origin;
  } catch {
    return null;
  }
}

function getHeaderString(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

/**
 * Enforces same-origin `Origin` or `Referer` headers on cookie-authenticated requests.
 */
export function assertSameOriginForCookieRequest(
  req: Request,
  corsOrigin?: string,
): void {
  const originHeader = getHeaderString(req.headers.origin);
  const refererHeader = getHeaderString(req.headers.referer);
  const candidate = originHeader ?? refererHeader;

  if (!candidate) {
    return;
  }

  const requestOrigin = parseOrigin(candidate);
  if (!requestOrigin) {
    throw new ForbiddenException('Invalid request origin');
  }

  const allowedOrigins = new Set<string>();
  const host = req.get('host');
  if (host) {
    allowedOrigins.add(`${req.protocol}://${host}`);
  }

  if (corsOrigin) {
    const configuredOrigin = parseOrigin(corsOrigin);
    if (configuredOrigin) {
      allowedOrigins.add(configuredOrigin);
    }
  }

  if (!allowedOrigins.has(requestOrigin)) {
    throw new ForbiddenException('Cross-origin cookie request rejected');
  }
}
