import { z } from 'zod';

function booleanFromEnv(defaultValue: boolean) {
  return z
    .enum(['true', 'false'])
    .optional()
    .transform((value) =>
      value === undefined ? defaultValue : value === 'true',
    );
}

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(604800),
  ENCRYPTION_KEY: z
    .string()
    .regex(
      /^[0-9a-fA-F]{64}$/,
      'ENCRYPTION_KEY must be a 64-character hex string',
    ),
  ADMIN_EMAIL: z.email(),
  ADMIN_PASSWORD: z.string().min(8),
  TRUST_PROXY: booleanFromEnv(false),
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
  CORS_ORIGIN: z.string().optional(),
  PLAYWRIGHT_ENABLED: booleanFromEnv(false),
  ALLOW_PRIVATE_NETWORKS: booleanFromEnv(true),
});

export type EnvConfig = z.infer<typeof envSchema>;

/**
 * Validates and normalizes process environment variables at startup.
 */
export function validateEnv(
  raw: Record<string, string | undefined>,
): EnvConfig {
  return envSchema.parse(raw);
}
