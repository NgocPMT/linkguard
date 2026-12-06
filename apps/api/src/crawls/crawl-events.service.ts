import { Inject, Injectable, Logger, type MessageEvent } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { Observable } from 'rxjs';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import {
  type CrawlPublishedEvent,
  type CrawlStreamEvent,
  crawlEventsChannel,
} from './crawls.constants.js';
import type {
  CrawlRunResponse,
  GraphEdge,
  GraphNode,
} from './crawls.schemas.js';

export interface CrawlSnapshotPayload {
  run: CrawlRunResponse;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

function isTerminalStatus(status: CrawlRunResponse['status']): boolean {
  return (
    status === 'completed' || status === 'cancelled' || status === 'failed'
  );
}

@Injectable()
export class CrawlEventsService {
  private readonly logger = new Logger(CrawlEventsService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async publish(crawlRunId: string, event: CrawlPublishedEvent): Promise<void> {
    if (this.redis.status === 'wait') {
      await this.redis.connect();
    }
    await this.redis.publish(
      crawlEventsChannel(crawlRunId),
      JSON.stringify(event),
    );
  }

  subscribe(
    crawlRunId: string,
    loadSnapshot: () => Promise<CrawlSnapshotPayload>,
  ): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      const channel = crawlEventsChannel(crawlRunId);
      const sub = this.redis.duplicate({ lazyConnect: true });
      let closed = false;
      let snapshotSent = false;
      const buffered: CrawlPublishedEvent[] = [];

      const cleanup = () => {
        if (closed) {
          return;
        }
        closed = true;
        void sub
          .unsubscribe(channel)
          .catch(() => undefined)
          .finally(() => {
            void sub.quit().catch(() => {
              sub.disconnect();
            });
          });
      };

      const emitEvent = (event: CrawlStreamEvent) => {
        if (closed) {
          return;
        }
        subscriber.next({
          type: event.type,
          data: event.data,
        });
        if (event.type === 'run:finished') {
          subscriber.complete();
          cleanup();
        }
      };

      sub.on('error', (error: unknown) => {
        this.logger.warn(
          `SSE subscriber error for crawl ${crawlRunId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });

      sub.on('message', (msgChannel: string, rawPayload: string) => {
        if (msgChannel !== channel || closed) {
          return;
        }
        let parsed: CrawlPublishedEvent;
        try {
          parsed = JSON.parse(rawPayload) as CrawlPublishedEvent;
        } catch {
          return;
        }
        if (!snapshotSent) {
          buffered.push(parsed);
          return;
        }
        emitEvent(parsed);
      });

      void (async () => {
        try {
          await sub.connect();
          if (closed) {
            return;
          }
          await sub.subscribe(channel);
          if (closed) {
            return;
          }

          const snapshot = await loadSnapshot();
          if (closed) {
            return;
          }

          emitEvent({ type: 'snapshot', data: snapshot });
          snapshotSent = true;

          if (isTerminalStatus(snapshot.run.status)) {
            emitEvent({
              type: 'run:finished',
              data: { run: snapshot.run },
            });
            return;
          }

          const pending = buffered.splice(0);
          for (const event of pending) {
            emitEvent(event);
          }
        } catch (error) {
          if (!closed) {
            subscriber.error(error);
          }
          cleanup();
        }
      })();

      return cleanup;
    });
  }
}
