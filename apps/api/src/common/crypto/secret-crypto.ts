import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ENV_CONFIG } from '../../config/app-config.module.js';
import type { EnvConfig } from '../../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const AUTH_TAG_BYTES = 16;

function parseHexKey(hexKey: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hexKey)) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string');
  }
  const key = Buffer.from(hexKey, 'hex');
  if (key.length !== KEY_BYTES) {
    throw new Error('ENCRYPTION_KEY must decode to 32 bytes');
  }
  return key;
}

/**
 * Encrypts a UTF-8 plaintext string using AES-256-GCM (`iv:tag:ciphertext` hex format).
 */
export function encryptSecret(plaintext: string, hexKey: string): string {
  const key = parseHexKey(hexKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`;
}

/**
 * Decrypts an AES-256-GCM payload formatted as `iv:tag:ciphertext` (hex).
 */
export function decryptSecret(payload: string, hexKey: string): string {
  const key = parseHexKey(hexKey);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format');
  }
  const [ivHex, tagHex, ciphertextHex] = parts;
  if (!ivHex || !tagHex || !ciphertextHex) {
    throw new Error('Invalid encrypted secret format');
  }

  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');

  if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES) {
    throw new Error('Invalid encrypted secret segment length');
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * Masks a secret string, preserving at most the trailing 4 characters.
 */
export function maskSecret(value: string): string {
  if (value.length <= 4) {
    return '****';
  }
  return `****${value.slice(-4)}`;
}

@Injectable()
export class SecretCryptoService {
  constructor(@Inject(ENV_CONFIG) private readonly config: EnvConfig) {}

  encryptJson(value: unknown): string {
    return encryptSecret(JSON.stringify(value), this.config.ENCRYPTION_KEY);
  }

  decryptJson<T>(payload: string): T {
    const plaintext = decryptSecret(payload, this.config.ENCRYPTION_KEY);
    return JSON.parse(plaintext) as T;
  }
}
