import type { AlertPayload } from './adapters/notification-adapter.interface.js';

export const NOTIFICATIONS_QUEUE_NAME = 'notifications';

export interface NotificationJobPayload {
  channelId: string;
  payload: AlertPayload;
}
