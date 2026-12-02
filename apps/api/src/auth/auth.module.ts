import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminBootstrapService } from './admin-bootstrap.service.js';
import { PasswordService } from './password.service.js';

@Module({
  imports: [UsersModule],
  providers: [PasswordService, AdminBootstrapService],
  exports: [PasswordService],
})
export class AuthModule {}
