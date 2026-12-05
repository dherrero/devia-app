import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CheckpointSuggestion } from '../../../../../shared/domain/checkpoint';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { CheckpointStateService } from './checkpoint-state.service';

let push: (e: CheckpointSuggestion) => void = () => undefined;
const onCheckpointSuggested = vi.fn((cb: (e: CheckpointSuggestion) => void) => {
  push = cb;
});
let reset: (e: { project: string }) => void = () => undefined;
const onSessionReset = vi.fn((cb: (e: { project: string }) => void) => {
  reset = cb;
});

const suggestion = (over: Partial<CheckpointSuggestion> = {}): CheckpointSuggestion => ({
  checkpointId: 'c1',
  project: 'proj-a',
  boundary: 'task_closed',
  contextPercent: 62,
  specId: 'S-9',
  taskId: 'T-1',
  brief: 'Checkpoint for spec S-9',
  ...over,
});

describe('CheckpointStateService (S-70)', () => {
  beforeEach(() => {
    onCheckpointSuggested.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: ElectronApiService, useValue: { onCheckpointSuggested, onSessionReset } }] });
  });

  it('starts empty and listens to main once', () => {
    const svc = TestBed.inject(CheckpointStateService);
    expect(onCheckpointSuggested).toHaveBeenCalledTimes(1);
    expect(svc.forProject('proj-a')).toBeNull();
  });

  it('keeps the latest suggestion of each project, and only for that project', () => {
    const svc = TestBed.inject(CheckpointStateService);
    push(suggestion());
    push(suggestion({ checkpointId: 'c2', project: 'proj-b' }));
    expect(svc.forProject('proj-a')?.checkpointId).toBe('c1');
    expect(svc.forProject('proj-b')?.checkpointId).toBe('c2');
    push(suggestion({ checkpointId: 'c3' }));
    expect(svc.forProject('proj-a')?.checkpointId).toBe('c3');
  });

  it('dismiss forgets only that project', () => {
    const svc = TestBed.inject(CheckpointStateService);
    push(suggestion());
    push(suggestion({ checkpointId: 'c2', project: 'proj-b' }));
    svc.dismiss('proj-a');
    expect(svc.forProject('proj-a')).toBeNull();
    expect(svc.forProject('proj-b')).not.toBeNull();
  });

  it('a session reset forgets that project\'s suggestion: its brief describes a session that is gone', () => {
    const svc = TestBed.inject(CheckpointStateService);
    push(suggestion());
    push(suggestion({ checkpointId: 'c2', project: 'proj-b' }));
    reset({ project: 'proj-a' });
    expect(svc.forProject('proj-a')).toBeNull();
    expect(svc.forProject('proj-b')).not.toBeNull();
  });

  it('a missing project never matches', () => {
    const svc = TestBed.inject(CheckpointStateService);
    push(suggestion());
    expect(svc.forProject(null)).toBeNull();
    expect(svc.forProject(undefined)).toBeNull();
    expect(svc.forProject('')).toBeNull();
  });
});
