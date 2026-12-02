import { describe, expect, it } from 'vitest';
import { PasswordService } from './password.service.js';

describe('PasswordService', () => {
  const service = new PasswordService({ logN: 10 });

  it('produces distinct salted hashes for identical passwords', async () => {
    const first = await service.hash('correct-horse-battery-staple');
    const second = await service.hash('correct-horse-battery-staple');

    expect(first).toMatch(/^\$scrypt\$/);
    expect(second).toMatch(/^\$scrypt\$/);
    expect(first).not.toBe(second);
  });

  it('verifies a matching password and rejects a wrong password', async () => {
    const encoded = await service.hash('super-secret-password');

    await expect(
      service.verify('super-secret-password', encoded),
    ).resolves.toBe(true);
    await expect(service.verify('wrong-password', encoded)).resolves.toBe(
      false,
    );
  });

  it('returns false without throwing for null, undefined, empty password, or corrupted hash', async () => {
    const encoded = await service.hash('super-secret-password');

    await expect(
      service.verify('super-secret-password', undefined),
    ).resolves.toBe(false);
    await expect(service.verify('super-secret-password', null)).resolves.toBe(
      false,
    );
    await expect(service.verify('', encoded)).resolves.toBe(false);
    await expect(
      service.verify('super-secret-password', 'not-a-valid-hash'),
    ).resolves.toBe(false);
  });
});
