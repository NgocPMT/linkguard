import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  defaultErrorCodeForStatus,
  type ErrorEnvelope,
} from '../errors/error-envelope.js';

interface HttpErrorPayload {
  code?: unknown;
  message?: unknown;
  details?: unknown;
}

function normalizeHttpException(
  exception: HttpException,
  statusCode: number,
): Pick<ErrorEnvelope, 'code' | 'message' | 'details'> {
  const rawResponse = exception.getResponse();

  if (typeof rawResponse === 'string') {
    return {
      code: defaultErrorCodeForStatus(statusCode),
      message: rawResponse,
    };
  }

  const payload = rawResponse as HttpErrorPayload;
  const code =
    typeof payload.code === 'string' && payload.code.length > 0
      ? payload.code
      : defaultErrorCodeForStatus(statusCode);

  if (Array.isArray(payload.message)) {
    return {
      code,
      message:
        statusCode === HttpStatus.BAD_REQUEST
          ? 'Validation failed'
          : exception.message,
      details: payload.message.map(String),
    };
  }

  const details = Array.isArray(payload.details)
    ? payload.details.map(String)
    : undefined;

  return {
    code,
    message:
      typeof payload.message === 'string' && payload.message.length > 0
        ? payload.message
        : exception.message,
    ...(details && details.length > 0 ? { details } : {}),
  };
}

/**
 * Formats all thrown exceptions (HTTP and unexpected runtime errors) into
 * LinkGuard's uniform JSON error envelope.
 */
@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const timestamp = new Date().toISOString();
    const path = request.originalUrl || request.url;

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const normalized = normalizeHttpException(exception, statusCode);

      const body: ErrorEnvelope = {
        statusCode,
        code: normalized.code,
        message: normalized.message,
        ...(normalized.details ? { details: normalized.details } : {}),
        timestamp,
        path,
      };

      response.status(statusCode).json(body);
      return;
    }

    this.logger.error(
      `Unhandled exception on ${request.method} ${path}`,
      exception instanceof Error ? exception.stack : String(exception),
    );

    const body: ErrorEnvelope = {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      timestamp,
      path,
    };

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(body);
  }
}
