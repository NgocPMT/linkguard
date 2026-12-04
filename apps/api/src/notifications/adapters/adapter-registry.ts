import { Inject, Injectable } from '@nestjs/common';
import type { ChannelType } from '../../channels/channels.schemas.js';
import type { NotificationAdapter } from './notification-adapter.interface.js';

export const NOTIFICATION_ADAPTERS = Symbol('NOTIFICATION_ADAPTERS');

@Injectable()
export class NotificationAdapterRegistry {
  private readonly adapters = new Map<ChannelType, NotificationAdapter>();

  constructor(@Inject(NOTIFICATION_ADAPTERS) adapters: NotificationAdapter[]) {
    for (const adapter of adapters) {
      this.adapters.set(adapter.type, adapter);
    }
  }

  get<TType extends ChannelType>(type: TType): NotificationAdapter<TType> {
    const adapter = this.adapters.get(type);
    if (!adapter) {
      throw new Error(
        `No notification adapter registered for channel type "${type}"`,
      );
    }
    return adapter as NotificationAdapter<TType>;
  }
}
