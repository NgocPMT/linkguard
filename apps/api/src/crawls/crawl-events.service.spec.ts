import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import { firstValueFrom, take, toArray } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { CrawlEventsService } from './crawl-events.service.js';
import { crawlEventsChannel } from './crawls.constants.js';
import type { CrawlRunResponse } from './crawls.schemas.js';

function makeRunResponse(
  status: CrawlRunResponse['status'] = 'running',
): CrawlRunResponse {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    siteId: '11111111-1111-4111-8111-111111111111',
    trigger: 'manual',
    status,
    bullJobId: 'job-1',
    totalUrls: 1,
    healthyCount: 1,
    warningCount: 0,
    brokenCount: 0,
    graphPrunedAt: null,
    startedAt: '2026-12-06T00:00:00.000Z',
    finishedAt: status === 'running' ? null : '2026-12-06T00:01:00.000Z',
    errorMessage: null,
    createdAt: '2026-12-06T00:00:00.000Z',
  };
}

class FakeSubscriber extends EventEmitter {
  connect = vi.fn().mockResolvedValue(undefined);
  subscribe = vi.fn().mockResolvedValue(1);
  unsubscribe = vi.fn().mockResolvedValue(0);
  quit = vi.fn().mockResolvedValue('OK');
  disconnect = vi.fn();
}

describe('CrawlEventsService', () => {
  it('publishes serialized events to crawl:events:<id>', async () => {
    const publish = vi.fn().mockResolvedValue(1);
    const redis = {
      status: 'ready',
      publish,
    } as unknown as Redis;

    const service = new CrawlEventsService(redis);
    await service.publish('22222222-2222-4222-8222-222222222222', {
      type: 'run:finished',
      data: { run: makeRunResponse('completed') },
    });

    expect(publish).toHaveBeenCalledWith(
      crawlEventsChannel('22222222-2222-4222-8222-222222222222'),
      expect.stringContaining('"type":"run:finished"'),
    );
  });

  it('emits snapshot and run:finished immediately for already-completed crawls', async () => {
    const sub = new FakeSubscriber();
    const redis = {
      status: 'ready',
      duplicate: vi.fn().mockReturnValue(sub),
    } as unknown as Redis;

    const service = new CrawlEventsService(redis);
    const completedRun = makeRunResponse('completed');
    const obs$ = service.subscribe(completedRun.id, async () => ({
      run: completedRun,
      nodes: [],
      edges: [],
    }));

    const events = await firstValueFrom(obs$.pipe(toArray()));
    expect(events).toHaveLength(2);
    expect(events[0]?.type).toBe('snapshot');
    expect(events[1]?.type).toBe('run:finished');
    expect(sub.unsubscribe).toHaveBeenCalledWith(
      crawlEventsChannel(completedRun.id),
    );
    await vi.waitFor(() => {
      expect(sub.quit).toHaveBeenCalledTimes(1);
    });
  });

  it('buffers live events during snapshot load, forwards stream, and closes on run:finished', async () => {
    const sub = new FakeSubscriber();
    const redis = {
      status: 'ready',
      duplicate: vi.fn().mockReturnValue(sub),
    } as unknown as Redis;

    const service = new CrawlEventsService(redis);
    const runningRun = makeRunResponse('running');
    const finishedRun = makeRunResponse('completed');
    const channel = crawlEventsChannel(runningRun.id);

    const obs$ = service.subscribe(runningRun.id, async () => {
      sub.emit(
        'message',
        channel,
        JSON.stringify({
          type: 'edge:discovered',
          data: {
            edge: {
              id: '44444444-4444-4444-8444-444444444444',
              source: '33333333-3333-4333-8333-333333333331',
              target: '33333333-3333-4333-8333-333333333332',
              anchorText: 'Docs',
            },
          },
        }),
      );
      setTimeout(() => {
        sub.emit(
          'message',
          channel,
          JSON.stringify({
            type: 'run:finished',
            data: { run: finishedRun },
          }),
        );
      }, 10);
      return {
        run: runningRun,
        nodes: [],
        edges: [],
      };
    });

    const events = await firstValueFrom(obs$.pipe(take(3), toArray()));
    expect(events.map((e) => e.type)).toEqual([
      'snapshot',
      'edge:discovered',
      'run:finished',
    ]);
  });
});
