import { z } from 'zod';

export const DependencyStatusSchema = z.enum(['up', 'down']);

export const HealthOkResponseSchema = z.object({
  status: z.literal('ok'),
  db: z.literal('up'),
  redis: z.literal('up'),
});

export const HealthErrorResponseSchema = z.object({
  status: z.literal('error'),
  db: DependencyStatusSchema,
  redis: DependencyStatusSchema,
});
