import {
  PasswordHasher,
  type PasswordHasherOptions,
} from '@nestjs/authentication';
import { Inject, Injectable, Optional } from '@nestjs/common';

export const PASSWORD_HASHER_OPTIONS = Symbol('PASSWORD_HASHER_OPTIONS');

@Injectable()
export class PasswordService {
  private readonly hasher: PasswordHasher;

  constructor(
    @Optional()
    @Inject(PASSWORD_HASHER_OPTIONS)
    options?: PasswordHasherOptions,
  ) {
    this.hasher = new PasswordHasher(options);
  }

  hash(password: string): Promise<string> {
    return this.hasher.hash(password);
  }

  async verify(
    password: string,
    encodedHash: string | null | undefined,
  ): Promise<boolean> {
    try {
      return await this.hasher.verify(password, encodedHash);
    } catch {
      return false;
    }
  }
}
