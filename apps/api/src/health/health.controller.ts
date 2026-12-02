import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator.js';
import { zodToOpenApiSchema } from '../openapi/openapi.js';
import {
  HealthErrorResponseSchema,
  HealthOkResponseSchema,
} from './health.schemas.js';
import { type HealthCheckResult, HealthService } from './health.service.js';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Check database and Redis readiness' })
  @ApiOkResponse({
    description: 'Database and Redis are reachable',
    schema: zodToOpenApiSchema(HealthOkResponseSchema),
  })
  @ApiServiceUnavailableResponse({
    description: 'One or more dependencies are unreachable',
    schema: zodToOpenApiSchema(HealthErrorResponseSchema),
  })
  async check(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthCheckResult> {
    const result = await this.healthService.check();
    res.status(
      result.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
    );
    return result;
  }
}
