import { z } from 'zod';
import { httpUrlSchema } from './site.js';

const discordWebhookUrlSchema = z.url().refine((value) => {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      /^([a-z0-9-]+\.)?discord(app)?\.com$/.test(parsed.hostname) &&
      parsed.pathname.startsWith('/api/webhooks/')
    );
  } catch {
    return false;
  }
}, 'Must be a valid Discord HTTPS webhook URL');

const slackWebhookUrlSchema = z.url().refine((value) => {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' && parsed.hostname === 'hooks.slack.com'
    );
  } catch {
    return false;
  }
}, 'Must be a valid Slack HTTPS webhook URL (hooks.slack.com)');

const discordChannelSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.literal('discord'),
  isEnabled: z.boolean().default(true),
  config: z.object({
    webhookUrl: discordWebhookUrlSchema,
  }),
});

const slackChannelSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.literal('slack'),
  isEnabled: z.boolean().default(true),
  config: z.object({
    webhookUrl: slackWebhookUrlSchema,
  }),
});

const telegramChannelSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.literal('telegram'),
  isEnabled: z.boolean().default(true),
  config: z.object({
    botToken: z.string().trim().min(1),
    chatId: z.string().trim().min(1),
  }),
});

const webhookChannelSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.literal('webhook'),
  isEnabled: z.boolean().default(true),
  config: z.object({
    url: httpUrlSchema,
    secret: z.string().min(1).optional(),
  }),
});

export const createChannelSchema = z.discriminatedUnion('type', [
  discordChannelSchema,
  slackChannelSchema,
  telegramChannelSchema,
  webhookChannelSchema,
]);

export const updateChannelSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  isEnabled: z.boolean().optional(),
  config: z
    .union([
      discordChannelSchema.shape.config,
      slackChannelSchema.shape.config,
      telegramChannelSchema.shape.config,
      webhookChannelSchema.shape.config,
    ])
    .optional(),
});

export type CreateChannelInput = z.infer<typeof createChannelSchema>;
export type UpdateChannelInput = z.infer<typeof updateChannelSchema>;
export type ChannelType = CreateChannelInput['type'];
