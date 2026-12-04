import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { EnvConfig } from '../../config/env.js';
import {
  SecretCryptoService,
  decryptSecret,
  encryptSecret,
  maskSecret,
} from './secret-crypto.js';

const TEST_HEX_KEY = randomBytes(32).toString('hex');

describe('secret-crypto', () => {
  describe('encryptSecret / decryptSecret', () => {
    it('round-trips a plaintext string', () => {
      const plaintext = '{"botToken":"123456:ABC-DEF","chatId":"-100999"}';
      const encrypted = encryptSecret(plaintext, TEST_HEX_KEY);

      expect(encrypted.split(':')).toHaveLength(3);
      expect(encrypted).not.toContain('123456:ABC-DEF');
      expect(decryptSecret(encrypted, TEST_HEX_KEY)).toBe(plaintext);
    });

    it('uses a unique IV per encryption call', () => {
      const plaintext = 'same-secret-payload';
      const first = encryptSecret(plaintext, TEST_HEX_KEY);
      const second = encryptSecret(plaintext, TEST_HEX_KEY);

      expect(first).not.toBe(second);
      expect(decryptSecret(first, TEST_HEX_KEY)).toBe(plaintext);
      expect(decryptSecret(second, TEST_HEX_KEY)).toBe(plaintext);
    });

    it('rejects tampered ciphertext, tag, or iv', () => {
      const encrypted = encryptSecret('sensitive-data', TEST_HEX_KEY);
      const [iv = '', tag = '', ciphertext = ''] = encrypted.split(':');
      const flippedCiphertext =
        (ciphertext[0] === 'a' ? 'b' : 'a') + ciphertext.slice(1);
      const flippedTag = (tag[0] === 'a' ? 'b' : 'a') + tag.slice(1);
      const flippedIv = (iv[0] === 'a' ? 'b' : 'a') + iv.slice(1);

      expect(() =>
        decryptSecret(`${iv}:${tag}:${flippedCiphertext}`, TEST_HEX_KEY),
      ).toThrow();
      expect(() =>
        decryptSecret(`${iv}:${flippedTag}:${ciphertext}`, TEST_HEX_KEY),
      ).toThrow();
      expect(() =>
        decryptSecret(`${flippedIv}:${tag}:${ciphertext}`, TEST_HEX_KEY),
      ).toThrow();
    });

    it('rejects wrong decryption key or malformed payload', () => {
      const encrypted = encryptSecret('secret', TEST_HEX_KEY);
      const otherKey = randomBytes(32).toString('hex');

      expect(() => decryptSecret(encrypted, otherKey)).toThrow();
      expect(() => decryptSecret('invalid-payload', TEST_HEX_KEY)).toThrow();
      expect(() => encryptSecret('secret', 'short-key')).toThrow();
      expect(() => decryptSecret(encrypted, 'short-key')).toThrow();
    });
  });

  describe('maskSecret', () => {
    it('masks long secrets leaving only the last 4 characters visible', () => {
      expect(maskSecret('123456:ABCDEF')).toBe('****CDEF');
      expect(maskSecret('super-secret-token')).toBe('****oken');
    });

    it('returns **** without leaking characters for short or empty secrets', () => {
      expect(maskSecret('')).toBe('****');
      expect(maskSecret('abc')).toBe('****');
      expect(maskSecret('abcd')).toBe('****');
    });
  });

  describe('SecretCryptoService', () => {
    it('encrypts and decrypts JSON objects using ENV_CONFIG.ENCRYPTION_KEY', () => {
      const service = new SecretCryptoService({
        ENCRYPTION_KEY: TEST_HEX_KEY,
      } as EnvConfig);

      const config = {
        webhookUrl: 'https://discord.com/api/webhooks/123/secret-token',
      };
      const encrypted = service.encryptJson(config);
      expect(encrypted).not.toContain('secret-token');
      expect(service.decryptJson<typeof config>(encrypted)).toEqual(config);
    });
  });
});
