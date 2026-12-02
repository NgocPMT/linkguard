import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminBootstrapService } from './admin-bootstrap.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { PasswordService } from './password.service.js';
import { RefreshTokensRepository } from './refresh-tokens.repository.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [
    PasswordService,
    AdminBootstrapService,
    RefreshTokensRepository,
    AuthService,
  ],
  exports: [PasswordService, RefreshTokensRepository, AuthService],
})
export class AuthModule {}
