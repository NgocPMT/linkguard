import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ENV_CONFIG } from '../config/app-config.module.js';
import type { EnvConfig } from '../config/env.js';
import { UsersRepository } from '../users/users.repository.js';
import { PasswordService } from './password.service.js';

@Injectable()
export class AdminBootstrapService implements OnModuleInit {
  constructor(
    @Inject(ENV_CONFIG) private readonly config: EnvConfig,
    private readonly usersRepository: UsersRepository,
    private readonly passwordService: PasswordService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureAdminUser();
  }

  async ensureAdminUser(): Promise<void> {
    if (process.env.LINKGUARD_SKIP_BOOTSTRAP === 'true') {
      return;
    }

    const existing = await this.usersRepository.findByEmail(
      this.config.ADMIN_EMAIL,
    );
    if (existing) {
      return;
    }

    const passwordHash = await this.passwordService.hash(
      this.config.ADMIN_PASSWORD,
    );
    await this.usersRepository.create({
      email: this.config.ADMIN_EMAIL,
      passwordHash,
    });
  }
}
