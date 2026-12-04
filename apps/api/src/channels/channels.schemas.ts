import { z } from 'zod';

export const ChannelTypeSchema = z.enum([
  'discord',
  'slack',
  'telegram',
  'webhook',
]);

export type ChannelType = z.infer<typeof ChannelTypeSchema>;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isDiscordWebhookUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'discord.com' ||
        parsed.hostname === 'discordapp.com') &&
      parsed.pathname.startsWith('/api/webhooks/')
    );
  } catch {
    return false;
  }
}

function isSlackWebhookUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' && parsed.hostname === 'hooks.slack.com'
    );
  } catch {
    return false;
  }
}

export const DiscordConfigSchema = z.object({
  webhookUrl: z.url().refine(isDiscordWebhookUrl, {
    message:
      'Discord webhookUrl must be an https://discord.com/api/webhooks/... or https://discordapp.com/api/webhooks/... URL',
  }),
});

export const SlackConfigSchema = z.object({
  webhookUrl: z.url().refine(isSlackWebhookUrl, {
    message: 'Slack webhookUrl must be an https://hooks.slack.com/... URL',
  }),
});

export const TelegramConfigSchema = z.object({
  botToken: z.string().trim().min(1),
  chatId: z.string().trim().min(1),
});

export const WebhookConfigSchema = z.object({
  url: z.url().refine(isHttpUrl, {
    message: 'Webhook url must use http or https',
  }),
  secret: z.string().trim().min(1).optional(),
});

export type DiscordConfig = z.infer<typeof DiscordConfigSchema>;
export type SlackConfig = z.infer<typeof SlackConfigSchema>;
export type TelegramConfig = z.infer<typeof TelegramConfigSchema>;
export type WebhookConfig = z.infer<typeof WebhookConfigSchema>;

export type ChannelConfig =
  | DiscordConfig
  | SlackConfig
  | TelegramConfig
  | WebhookConfig;

export const CHANNEL_CONFIG_SCHEMAS = {
  discord: DiscordConfigSchema,
  slack: SlackConfigSchema,
  telegram: TelegramConfigSchema,
  webhook: WebhookConfigSchema,
} as const;

const ChannelNameSchema = z.string().trim().min(1).max(100);

export const CreateChannelSchema = z.discriminatedUnion('type', [
  z.object({
    name: ChannelNameSchema,
    type: z.literal('discord'),
    isEnabled: z.boolean().default(true),
    config: DiscordConfigSchema,
  }),
  z.object({
    name: ChannelNameSchema,
    type: z.literal('slack'),
    isEnabled: z.boolean().default(true),
    config: SlackConfigSchema,
  }),
  z.object({
    name: ChannelNameSchema,
    type: z.literal('telegram'),
    isEnabled: z.boolean().default(true),
    config: TelegramConfigSchema,
  }),
  z.object({
    name: ChannelNameSchema,
    type: z.literal('webhook'),
    isEnabled: z.boolean().default(true),
    config: WebhookConfigSchema,
  }),
]);

export type CreateChannelInput = z.infer<typeof CreateChannelSchema>;

export const UpdateChannelSchema = z.object({
  name: ChannelNameSchema.optional(),
  isEnabled: z.boolean().optional(),
  config: z
    .union([
      DiscordConfigSchema,
      SlackConfigSchema,
      TelegramConfigSchema,
      WebhookConfigSchema,
    ])
    .optional(),
});

export type UpdateChannelInput = z.infer<typeof UpdateChannelSchema>;

export const ChannelIdParamSchema = z.object({
  id: z.uuid(),
});

export const MaskedDiscordConfigSchema = z.object({
  webhookUrl: z.string(),
});

export const MaskedSlackConfigSchema = z.object({
  webhookUrl: z.string(),
});

export const MaskedTelegramConfigSchema = z.object({
  botToken: z.string(),
  chatId: z.string(),
});

export const MaskedWebhookConfigSchema = z.object({
  url: z.string(),
  secret: z.string().nullable(),
});

export const MaskedChannelConfigSchema = z.union([
  MaskedDiscordConfigSchema,
  MaskedSlackConfigSchema,
  MaskedTelegramConfigSchema,
  MaskedWebhookConfigSchema,
]);

export type MaskedChannelConfig = z.infer<typeof MaskedChannelConfigSchema>;

export const MaskedChannelResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  type: ChannelTypeSchema,
  isEnabled: z.boolean(),
  config: MaskedChannelConfigSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type MaskedChannelResponse = z.infer<typeof MaskedChannelResponseSchema>;

export const ChannelListResponseSchema = z.object({
  items: z.array(MaskedChannelResponseSchema),
});

export type ChannelListResponse = z.infer<typeof ChannelListResponseSchema>;

export const TestChannelResponseSchema = z.object({
  ok: z.literal(true),
  latencyMs: z.number().int().nonnegative(),
});

export type TestChannelResponse = z.infer<typeof TestChannelResponseSchema>;
