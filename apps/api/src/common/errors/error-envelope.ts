import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';

export const DomainErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CRAWL_ALREADY_ACTIVE',
  'INVALID_STATE_TRANSITION',
  'CONFLICT',
  'RATE_LIMITED',
  'CHANNEL_DELIVERY_FAILED',
  'BAD_GATEWAY',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
]);

export type DomainErrorCode = z.infer<typeof DomainErrorCodeSchema>;

export const ErrorEnvelopeSchema = z.object({
  statusCode: z.number().int(),
  code: z.string().min(1),
  message: z.string(),
  details: z.array(z.string()).optional(),
  timestamp: z.string(),
  path: z.string(),
});

export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

const STATUS_CODE_MAP: Partial<Record<number, DomainErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_ERROR',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
  [HttpStatus.BAD_GATEWAY]: 'BAD_GATEWAY',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

/**
 * Maps an HTTP status code to its default LinkGuard domain error code.
 */
export function defaultErrorCodeForStatus(statusCode: number): DomainErrorCode {
  return STATUS_CODE_MAP[statusCode] ?? 'INTERNAL_ERROR';
}
