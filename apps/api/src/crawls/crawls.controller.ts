import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  type MessageEvent,
  Param,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { zodToOpenApiSchema } from '../openapi/openapi.js';
import {
  type CrawlGraphQuery,
  CrawlGraphQuerySchema,
  type CrawlGraphResponse,
  CrawlGraphResponseSchema,
  CrawlIdParamSchema,
  type CrawlListQuery,
  CrawlListQuerySchema,
  type CrawlRunListResponse,
  CrawlRunListResponseSchema,
  type CrawlRunResponse,
  CrawlRunResponseSchema,
} from './crawls.schemas.js';
import { CrawlsService } from './crawls.service.js';

const UuidParamSchema = CrawlIdParamSchema.shape.id;

@ApiTags('Crawls')
@ApiBearerAuth('bearer')
@ApiCookieAuth('lg_session')
@Controller()
export class CrawlsController {
  constructor(private readonly crawlsService: CrawlsService) {}

  @Post('sites/:id/crawls')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Trigger a manual crawl for a site' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiAcceptedResponse({
    description: 'Crawl queued',
    schema: zodToOpenApiSchema(CrawlRunResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid site ID format' })
  @ApiNotFoundResponse({ description: 'Site not found' })
  @ApiConflictResponse({ description: 'Site already has an active crawl' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async triggerCrawl(
    @Param('id', { schema: UuidParamSchema }) siteId: string,
  ): Promise<CrawlRunResponse> {
    return this.crawlsService.triggerCrawl(siteId);
  }

  @Get('sites/:id/crawls')
  @ApiOperation({ summary: 'List crawl runs for a site' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'cursor', required: false, format: 'uuid', type: String })
  @ApiOkResponse({
    description: 'Paginated crawl runs for the site',
    schema: zodToOpenApiSchema(CrawlRunListResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid site ID or query parameters' })
  @ApiNotFoundResponse({ description: 'Site not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async findBySiteId(
    @Param('id', { schema: UuidParamSchema }) siteId: string,
    @Query({ schema: CrawlListQuerySchema }) query: CrawlListQuery,
  ): Promise<CrawlRunListResponse> {
    return this.crawlsService.findBySiteId(siteId, query);
  }

  @Get('crawls/:id')
  @ApiOperation({ summary: 'Get details for a crawl run' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiOkResponse({
    description: 'Crawl run details',
    schema: zodToOpenApiSchema(CrawlRunResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid crawl run ID format' })
  @ApiNotFoundResponse({ description: 'Crawl run not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async findById(
    @Param('id', { schema: UuidParamSchema }) runId: string,
  ): Promise<CrawlRunResponse> {
    return this.crawlsService.findById(runId);
  }

  @Post('crawls/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a queued or running crawl' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiOkResponse({
    description: 'Crawl run cancellation requested or completed',
    schema: zodToOpenApiSchema(CrawlRunResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid crawl run ID format' })
  @ApiNotFoundResponse({ description: 'Crawl run not found' })
  @ApiConflictResponse({ description: 'Crawl is already in a terminal state' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async cancelCrawl(
    @Param('id', { schema: UuidParamSchema }) runId: string,
  ): Promise<CrawlRunResponse> {
    return this.crawlsService.cancelCrawl(runId);
  }

  @Get('crawls/:id/graph')
  @ApiOperation({ summary: 'Get filtered crawl graph nodes and edges' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiQuery({
    name: 'health',
    required: false,
    enum: ['all', 'healthy', 'warning', 'broken'],
  })
  @ApiQuery({
    name: 'scope',
    required: false,
    enum: ['all', 'internal', 'external'],
  })
  @ApiOkResponse({
    description: 'Filtered crawl graph snapshot',
    schema: zodToOpenApiSchema(CrawlGraphResponseSchema),
  })
  @ApiBadRequestResponse({
    description: 'Invalid crawl run ID or filter parameters',
  })
  @ApiNotFoundResponse({ description: 'Crawl run not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async getGraph(
    @Param('id', { schema: UuidParamSchema }) runId: string,
    @Query({ schema: CrawlGraphQuerySchema }) query: CrawlGraphQuery,
  ): Promise<CrawlGraphResponse> {
    return this.crawlsService.getGraph(runId, query);
  }

  @Sse('crawls/:id/stream')
  @ApiOperation({ summary: 'Stream live crawl progress and graph updates' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiOkResponse({ description: 'Server-Sent Events stream for crawl run' })
  @ApiBadRequestResponse({ description: 'Invalid crawl run ID format' })
  @ApiNotFoundResponse({ description: 'Crawl run not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async streamCrawl(
    @Param('id', { schema: UuidParamSchema }) runId: string,
  ): Promise<Observable<MessageEvent>> {
    return this.crawlsService.streamCrawl(runId);
  }
}
