import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminBootstrapService } from './admin-bootstrap.service.js';
import { PasswordService } from './password.service.js';
import { RefreshTokensRepository } from './refresh-tokens.repository.js';

@Module({
  imports: [UsersModule],
  providers: [PasswordService, AdminBootstrapService, RefreshTokensRepository],
  exports: [PasswordService, RefreshTokensRepository],
})
export class AuthModule {}
