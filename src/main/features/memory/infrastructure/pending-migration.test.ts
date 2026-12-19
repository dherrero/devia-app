import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MemoryUseCase } from '../application/memory.use-case';
import { MemoryStore } from './memory-store';
import { migratePendingMemory } from './pending-migration';

describe('migratePendingMemory (S-95)', () => {
  let dir: string;
  let store: MemoryStore;
  let useCase: MemoryUseCase;
  const KEY = 'Users-me-proj';

  const prop = (n: number, extra: Record<string, unknown> = {}) => ({
    id: `prop-${n}`, scope: 'project', type: 'decision', title: `Title ${n}`, content: `Body ${n}`, createdAt: 1, ...extra,
  });
  const write = (file: string, data: unknown) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data), 'utf8');
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-mig-'));
    store = new MemoryStore(() => dir);
    useCase = new MemoryUseCase(store);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('promotes pending proposals of both scopes and removes the queues', () => {
    write(path.join(dir, 'projects', KEY, 'memory-pending.json'), { version: 1, nextId: 3, proposals: [prop(1), prop(2)] });
    write(path.join(dir, 'memory-pending-global.json'), { version: 1, nextId: 2, proposals: [prop(1, { scope: 'personal', title: 'Mine' })] });
    expect(migratePendingMemory(dir, useCase)).toEqual({ promoted: 3, sessionsCleared: 0 });
    expect(useCase.search('Title', { scope: 'project', projectPath: KEY })).toHaveLength(2);
    expect(useCase.search('Mine', { scope: 'personal' })).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, 'projects', KEY, 'memory-pending.json'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'memory-pending-global.json'))).toBe(false);
  });

  it('is idempotent and harmless with nothing to do', () => {
    expect(migratePendingMemory(dir, useCase)).toEqual({ promoted: 0, sessionsCleared: 0 });
    write(path.join(dir, 'projects', KEY, 'memory-pending.json'), { proposals: [prop(1)] });
    migratePendingMemory(dir, useCase);
    expect(migratePendingMemory(dir, useCase)).toEqual({ promoted: 0, sessionsCleared: 0 });
    expect(useCase.search('Title', { scope: 'project', projectPath: KEY })).toHaveLength(1);
  });

  it('does not duplicate a proposal that already exists as an observation', () => {
    useCase.save({ title: 'Title 1', content: 'Body 1', scope: 'project', projectPath: KEY });
    write(path.join(dir, 'projects', KEY, 'memory-pending.json'), { proposals: [prop(1)] });
    migratePendingMemory(dir, useCase);
    expect(useCase.search('Title', { scope: 'project', projectPath: KEY })).toHaveLength(1);
  });

  it('skips a malformed proposal and a corrupt queue without aborting the rest', () => {
    write(path.join(dir, 'projects', KEY, 'memory-pending.json'), { proposals: [null, { id: 'x' }, prop(2)] });
    fs.mkdirSync(path.join(dir, 'projects', 'other'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'projects', 'other', 'memory-pending.json'), '{not json', 'utf8');
    expect(migratePendingMemory(dir, useCase).promoted).toBe(1);
  });

  it('drops the unreviewed flag so the summary reaches the recall', () => {
    const file = store.fileFor('project', KEY);
    useCase.sessionSummary({ content: 'agent summary', sessionId: 's1', projectPath: KEY });
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { sessions: Array<Record<string, unknown>> };
    doc.sessions.forEach((x) => { x['unreviewed'] = true; });
    fs.writeFileSync(file, JSON.stringify(doc), 'utf8');
    store.invalidate('project', KEY);
    expect(migratePendingMemory(dir, useCase)).toEqual({ promoted: 0, sessionsCleared: 1 });
    store.invalidate('project', KEY);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('"unreviewed"');
    expect(useCase.context({ scope: 'project', projectPath: KEY, includeAuto: false }).sessions).toHaveLength(1);
  });
});
