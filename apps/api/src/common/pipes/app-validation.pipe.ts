import {
  BadRequestException,
  Injectable,
  StandardSchemaValidationPipe,
} from '@nestjs/common';

/**
 * Validates route inputs decorated with Standard Schema schemas (such as Zod)
 * and throws a structured `VALIDATION_ERROR` payload on failure.
 */
@Injectable()
export class AppValidationPipe extends StandardSchemaValidationPipe {
  constructor() {
    super({ transform: true });
    this.exceptionFactory = (issues) =>
      new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: this.formatIssueMessages(issues),
      });
  }
}
