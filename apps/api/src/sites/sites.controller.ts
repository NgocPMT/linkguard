import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { zodToOpenApiSchema } from '../openapi/openapi.js';
import {
  type CreateSiteInput,
  CreateSiteSchema,
  type ReplaceSiteChannelsInput,
  ReplaceSiteChannelsSchema,
  type SiteChannelsResponse,
  SiteChannelsResponseSchema,
  SiteIdParamSchema,
  type SiteListResponse,
  SiteListResponseSchema,
  type SiteResponse,
  SiteResponseSchema,
  type UpdateSiteInput,
  UpdateSiteSchema,
} from './sites.schemas.js';
import { SitesService } from './sites.service.js';

const SiteUuidSchema = SiteIdParamSchema.shape.id;

@ApiTags('Sites')
@ApiBearerAuth('bearer')
@ApiCookieAuth('lg_session')
@Controller('sites')
export class SitesController {
  constructor(private readonly sitesService: SitesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a monitored site' })
  @ApiBody({ schema: zodToOpenApiSchema(CreateSiteSchema) })
  @ApiCreatedResponse({
    description: 'Monitored site created',
    schema: zodToOpenApiSchema(SiteResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid site configuration' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async create(
    @Body({ schema: CreateSiteSchema }) body: CreateSiteInput,
  ): Promise<SiteResponse> {
    return this.sitesService.create(body);
  }

  @Get()
  @ApiOperation({ summary: 'List all monitored sites' })
  @ApiOkResponse({
    description: 'List of monitored sites',
    schema: zodToOpenApiSchema(SiteListResponseSchema),
  })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async findAll(): Promise<SiteListResponse> {
    return this.sitesService.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a monitored site by ID' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiOkResponse({
    description: 'Monitored site details',
    schema: zodToOpenApiSchema(SiteResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid site ID format' })
  @ApiNotFoundResponse({ description: 'Site not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async findOne(
    @Param('id', { schema: SiteUuidSchema }) id: string,
  ): Promise<SiteResponse> {
    return this.sitesService.findById(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a monitored site' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiBody({ schema: zodToOpenApiSchema(UpdateSiteSchema) })
  @ApiOkResponse({
    description: 'Updated monitored site',
    schema: zodToOpenApiSchema(SiteResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid site ID or update payload' })
  @ApiNotFoundResponse({ description: 'Site not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async update(
    @Param('id', { schema: SiteUuidSchema }) id: string,
    @Body({ schema: UpdateSiteSchema }) body: UpdateSiteInput,
  ): Promise<SiteResponse> {
    return this.sitesService.update(id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a monitored site' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiNoContentResponse({ description: 'Monitored site deleted' })
  @ApiBadRequestResponse({ description: 'Invalid site ID format' })
  @ApiNotFoundResponse({ description: 'Site not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async remove(
    @Param('id', { schema: SiteUuidSchema }) id: string,
  ): Promise<void> {
    return this.sitesService.delete(id);
  }

  @Put(':id/channels')
  @ApiOperation({
    summary: 'Replace subscribed notification channels for a site',
  })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiBody({ schema: zodToOpenApiSchema(ReplaceSiteChannelsSchema) })
  @ApiOkResponse({
    description: 'Updated site channel subscriptions',
    schema: zodToOpenApiSchema(SiteChannelsResponseSchema),
  })
  @ApiBadRequestResponse({
    description: 'Invalid site ID or unknown notification channel ID',
  })
  @ApiNotFoundResponse({ description: 'Site not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async replaceChannels(
    @Param('id', { schema: SiteUuidSchema }) id: string,
    @Body({ schema: ReplaceSiteChannelsSchema })
    body: ReplaceSiteChannelsInput,
  ): Promise<SiteChannelsResponse> {
    return this.sitesService.replaceChannels(id, body.channelIds);
  }
}
