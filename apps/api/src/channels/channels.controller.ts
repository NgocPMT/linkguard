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
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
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
  ChannelIdParamSchema,
  type ChannelListResponse,
  ChannelListResponseSchema,
  type CreateChannelInput,
  CreateChannelSchema,
  type MaskedChannelResponse,
  MaskedChannelResponseSchema,
  type TestChannelResponse,
  TestChannelResponseSchema,
  type UpdateChannelInput,
  UpdateChannelSchema,
} from './channels.schemas.js';
import { ChannelsService } from './channels.service.js';

const ChannelUuidSchema = ChannelIdParamSchema.shape.id;

@ApiTags('Notification Channels')
@ApiBearerAuth('bearer')
@ApiCookieAuth('lg_session')
@Controller('channels')
export class ChannelsController {
  constructor(private readonly channelsService: ChannelsService) {}

  @Get()
  @ApiOperation({ summary: 'List all notification channels (secrets masked)' })
  @ApiOkResponse({
    description: 'List of notification channels',
    schema: zodToOpenApiSchema(ChannelListResponseSchema),
  })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async findAll(): Promise<ChannelListResponse> {
    return this.channelsService.findAll();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a notification channel' })
  @ApiBody({ schema: zodToOpenApiSchema(CreateChannelSchema) })
  @ApiCreatedResponse({
    description: 'Notification channel created (secrets masked)',
    schema: zodToOpenApiSchema(MaskedChannelResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid channel configuration' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async create(
    @Body({ schema: CreateChannelSchema }) body: CreateChannelInput,
  ): Promise<MaskedChannelResponse> {
    return this.channelsService.create(body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a notification channel' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiBody({ schema: zodToOpenApiSchema(UpdateChannelSchema) })
  @ApiOkResponse({
    description: 'Notification channel updated (secrets masked)',
    schema: zodToOpenApiSchema(MaskedChannelResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid channel ID or configuration' })
  @ApiNotFoundResponse({ description: 'Notification channel not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async update(
    @Param('id', { schema: ChannelUuidSchema }) id: string,
    @Body({ schema: UpdateChannelSchema }) body: UpdateChannelInput,
  ): Promise<MaskedChannelResponse> {
    return this.channelsService.update(id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a notification channel' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiNoContentResponse({ description: 'Notification channel deleted' })
  @ApiBadRequestResponse({ description: 'Invalid channel ID format' })
  @ApiNotFoundResponse({ description: 'Notification channel not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async delete(
    @Param('id', { schema: ChannelUuidSchema }) id: string,
  ): Promise<void> {
    await this.channelsService.delete(id);
  }

  @Post(':id/test')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a synchronous test alert to a channel' })
  @ApiParam({ name: 'id', format: 'uuid', type: 'string' })
  @ApiOkResponse({
    description: 'Test alert delivered',
    schema: zodToOpenApiSchema(TestChannelResponseSchema),
  })
  @ApiBadRequestResponse({ description: 'Invalid channel ID format' })
  @ApiNotFoundResponse({ description: 'Notification channel not found' })
  @ApiBadGatewayResponse({
    description: 'Channel delivery failed or timed out',
  })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async sendTest(
    @Param('id', { schema: ChannelUuidSchema }) id: string,
  ): Promise<TestChannelResponse> {
    return this.channelsService.sendTest(id);
  }
}
