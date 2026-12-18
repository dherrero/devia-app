import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { Routine, RoutineRun } from '../../../../../shared/domain/routine';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { RoutinesStateService } from './routines-state.service';

const routine = (id: string): Routine => ({
  id,
  name: id,
  project: 'p',
  schedule: { kind: 'daily', time: '08:00' },
  action: { kind: 'prompt', text: 'x' },
  enabled: true,
  createdAt: 0,
  nextRunAt: 1,
});

function setup(initial: Routine[] = [routine('a')]) {
  let list = initial;
  let changed: () => void = () => undefined;
  const runs: RoutineRun[] = [{ id: 'r1', routineId: 'a', trigger: 'manual', startedAt: 1, status: 'completed', turns: 1 }];
  const api = {
    routinesList: vi.fn(async () => list),
    routinesSave: vi.fn(async (i: { name: string }) => {
      const saved = { ...routine('new'), name: i.name };
      list = [...list, saved];
      return saved;
    }),
    routinesDelete: vi.fn(async (id: string) => { list = list.filter((r) => r.id !== id); return true; }),
    routinesSetEnabled: vi.fn(async () => null),
    routinesRunNow: vi.fn(async () => ({ ok: true })),
    routinesRuns: vi.fn(async () => runs),
    onRoutinesChanged: vi.fn((cb: () => void) => { changed = cb; }),
  };
  TestBed.configureTestingModule({ providers: [{ provide: ElectronApiService, useValue: api }] });
  const service = TestBed.inject(RoutinesStateService);
  return { service, api, fire: () => changed(), setList: (l: Routine[]) => { list = l; } };
}

describe('RoutinesStateService', () => {
  it('loads routines on creation', async () => {
    const { service } = setup();
    await vi.waitFor(() => expect(service.routines()).toHaveLength(1));
    expect(service.loaded()).toBe(true);
  });

  it('refreshes when the main process reports a change', async () => {
    const { service, fire, setList } = setup();
    await vi.waitFor(() => expect(service.routines()).toHaveLength(1));
    setList([routine('a'), routine('b')]);
    fire();
    await vi.waitFor(() => expect(service.routines()).toHaveLength(2));
  });

  it('select loads the runs of that routine', async () => {
    const { service, api } = setup();
    await service.select('a');
    expect(api.routinesRuns).toHaveBeenCalledWith('a');
    expect(service.runs()).toHaveLength(1);
    expect(service.selected()?.id).toBe('a');
  });

  it('save selects the saved routine; remove clears a vanished selection', async () => {
    const { service } = setup();
    const saved = await service.save({
      name: 'N', project: 'p', schedule: { kind: 'daily', time: '08:00' },
      action: { kind: 'prompt', text: 'x' }, enabled: true,
    });
    expect(service.selectedId()).toBe(saved.id);
    await service.remove(saved.id);
    expect(service.selectedId()).toBeNull();
  });
});
