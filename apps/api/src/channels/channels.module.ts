import { Module } from '@nestjs/common';
import { SecretCryptoService } from '../common/crypto/secret-crypto.js';
import { ChannelsController } from './channels.controller.js';
import { ChannelsRepository } from './channels.repository.js';
import { ChannelsService } from './channels.service.js';

@Module({
  controllers: [ChannelsController],
  providers: [SecretCryptoService, ChannelsRepository, ChannelsService],
  exports: [ChannelsRepository, ChannelsService],
})
export class ChannelsModule {}
