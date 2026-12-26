import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConfigRepository } from '../../../shared/ports';
import type { QueueItem } from '../../../../shared/domain/queue';
import { FsQueueRepository } from './fs-queue-store';

describe('FsQueueRepository', () => {
  let dir: string;
  let file: string;
  const repo = (): FsQueueRepository =>
    new FsQueueRepository({ deviaDir: () => dir } as unknown as ConfigRepository);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-queue-'));
    file = path.join(dir, 'queues.json');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const roundTrip = (item: QueueItem) => {
    const writer = repo();
    writer.save(new Map([['demo', { items: [item], paused: false }]]));
    writer.flush();
    return repo().load().get('demo');
  };

  it('keeps every field of a queued instruction across a restart (S-108 Z1-3)', () => {
    const item: Required<QueueItem> = {
      id: 'a',
      text: 'do it',
      createdAt: 5,
      displayText: 'Do it',
      mode: 'plan',
      origin: 'remote',
      baseProject: 'demo',
      runKey: 'demo#2',
      isolate: true,
      sessionId: 's-1',
      agentIdOverride: 'codex',
    };

    expect(roundTrip(item)).toEqual({ items: [item], paused: false });
  });

  it('does not pause a current queue whose item has no mode', () => {
    expect(roundTrip({ id: 'a', text: 'x', createdAt: 1 })?.paused).toBe(false);
  });

  it('loads a queue from the old format paused, since its run mode was never saved', () => {
    fs.writeFileSync(file, JSON.stringify({
      version: 1,
      queues: { demo: { items: [{ id: 'a', text: 'x', createdAt: 1 }], paused: false } },
    }));

    expect(repo().load().get('demo')).toEqual({
      items: [{ id: 'a', text: 'x', createdAt: 1 }],
      paused: true,
    });
  });

  it('drops values of the wrong type instead of handing them to the runner', () => {
    fs.writeFileSync(file, JSON.stringify({
      version: 2,
      queues: {
        demo: {
          paused: false,
          items: [{ id: 'a', text: 'x', createdAt: 1, mode: 'root', isolate: 'yes', sessionId: 7, origin: 'other' }],
        },
      },
    }));

    expect(repo().load().get('demo')).toEqual({ items: [{ id: 'a', text: 'x', createdAt: 1 }], paused: true });
  });

  it('sets a corrupt file aside instead of writing over it', () => {
    fs.writeFileSync(file, '{ not json');

    expect(repo().load().size).toBe(0);
    expect(fs.readFileSync(`${file}.corrupt`, 'utf8')).toBe('{ not json');
  });
});
