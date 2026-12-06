import { forwardRef, Module } from '@nestjs/common';
import { SecretCryptoService } from '../common/crypto/secret-crypto.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ChannelsController } from './channels.controller.js';
import { ChannelsRepository } from './channels.repository.js';
import { ChannelsService } from './channels.service.js';

@Module({
  imports: [forwardRef(() => NotificationsModule)],
  controllers: [ChannelsController],
  providers: [SecretCryptoService, ChannelsRepository, ChannelsService],
  exports: [SecretCryptoService, ChannelsRepository, ChannelsService],
})
export class ChannelsModule {}
