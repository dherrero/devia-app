import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ElectronApiService } from '../../../../core/services/electron-api.service';
import { RoutinesStateService } from '../../services/routines-state.service';
import { RoutineFormComponent } from './routine-form.component';

describe('RoutineFormComponent', () => {
  let fixture: ComponentFixture<RoutineFormComponent>;
  let cmp: RoutineFormComponent;
  const save = vi.fn();
  const kanbanBoard = vi.fn();

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;

  beforeEach(async () => {
    save.mockReset();
    kanbanBoard.mockReset();
    kanbanBoard.mockResolvedValue({
      specs: [
        { id: 'S-1', title: 'Weekly review' },
        { id: 'S-2', title: 'Old', archivedAt: 5 },
      ],
    });
    await TestBed.configureTestingModule({
      imports: [RoutineFormComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: ElectronApiService,
          useValue: { listAgents: async () => [{ id: 'claude', name: 'Claude', available: true }], kanbanBoard },
        },
        { provide: RoutinesStateService, useValue: { save } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(RoutineFormComponent);
    cmp = fixture.componentInstance;
    fixture.componentRef.setInput('project', 'proj-a');
    fixture.detectChanges();
  });

  it('cannot save without a name, a prompt and the yolo acknowledgement', () => {
    expect(cmp.valid()).toBe(false);
    cmp.name.set('Daily');
    cmp.promptText.set('do it');
    expect(cmp.valid()).toBe(false); // still missing the acknowledgement
    cmp.yoloAck.set(true);
    expect(cmp.valid()).toBe(true);
  });

  it('shows a validation error for a 4-field cron and blocks saving', () => {
    cmp.name.set('x'); cmp.promptText.set('y'); cmp.yoloAck.set(true);
    cmp.scheduleKind.set('cron');
    cmp.cron.set('* * * *');
    fixture.detectChanges();
    expect(cmp.valid()).toBe(false);
    expect(el().querySelector('[data-testid="rf-schedule-error"]')).not.toBeNull();
    expect(cmp.preview()).toEqual([]);
  });

  it('previews the next three runs of a valid schedule', () => {
    cmp.scheduleKind.set('interval');
    cmp.everyHours.set(2);
    fixture.detectChanges();
    expect(cmp.preview()).toHaveLength(3);
    expect(el().querySelector('[data-testid="rf-preview"]')).not.toBeNull();
  });

  it('the kanban action lists only active specs of the chosen project', async () => {
    fixture.componentRef.setInput('project', 'proj-b');
    cmp.actionKind.set('kanban');
    fixture.detectChanges();
    await vi.waitFor(() => expect(cmp.specs()).toEqual([{ id: 'S-1', title: 'Weekly review' }]));
    expect(kanbanBoard).toHaveBeenCalledWith('proj-b');
  });

  it('submits the built input and emits saved', async () => {
    save.mockResolvedValue({ id: 'r1' });
    const saved = vi.fn();
    cmp.saved.subscribe(saved);
    cmp.name.set(' Daily '); cmp.promptText.set('do it'); cmp.yoloAck.set(true);
    cmp.time.set('08:30');
    await cmp.submit();
    expect(save).toHaveBeenCalledWith({
      name: 'Daily',
      project: 'proj-a',
      schedule: { kind: 'daily', time: '08:30' },
      action: { kind: 'prompt', text: 'do it' },
      isolate: true,
      enabled: true,
    });
    expect(saved).toHaveBeenCalled();
  });

  it('shows the main-process error and does not emit saved', async () => {
    save.mockRejectedValue(new Error("Error invoking remote method 'routines:save': Error: Unknown project: x"));
    const saved = vi.fn();
    cmp.saved.subscribe(saved);
    cmp.name.set('a'); cmp.promptText.set('b'); cmp.yoloAck.set(true);
    await cmp.submit();
    expect(cmp.error()).toBe('Unknown project: x');
    expect(saved).not.toHaveBeenCalled();
  });

  it('has no project selector and saves for the project input', async () => {
    expect(el().querySelector('[data-testid="rf-project"]')).toBeNull();
    save.mockResolvedValue({ id: 'r1' });
    fixture.componentRef.setInput('project', 'proj-b');
    cmp.name.set('a'); cmp.promptText.set('b'); cmp.yoloAck.set(true);
    await cmp.submit();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ project: 'proj-b' }));
  });

  it('the worktree checkbox is checked for a new routine and saves isolate: true', async () => {
    save.mockResolvedValue({ id: 'r1' });
    const box = el().querySelector<HTMLInputElement>('[data-testid="rf-isolate"]');
    expect(box).not.toBeNull();
    expect(box?.checked).toBe(true);
    cmp.name.set('a'); cmp.promptText.set('b'); cmp.yoloAck.set(true);
    await cmp.submit();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ isolate: true }));
  });

  it('unchecking it saves isolate: false (a routine that only reads or reviews)', async () => {
    save.mockResolvedValue({ id: 'r1' });
    const box = el().querySelector<HTMLInputElement>('[data-testid="rf-isolate"]')!;
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    cmp.name.set('a'); cmp.promptText.set('b'); cmp.yoloAck.set(true);
    await cmp.submit();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ isolate: false }));
  });

  it('the open-PR checkbox only exists while the worktree one is checked, and unchecking the worktree clears it', () => {
    const openPrBox = (): HTMLInputElement | null => el().querySelector('[data-testid="rf-open-pr"]');
    expect(openPrBox()).not.toBeNull();
    expect(openPrBox()?.checked).toBe(false); // default off
    cmp.openPr.set(true);
    cmp.setIsolate(false);
    fixture.detectChanges();
    expect(openPrBox()).toBeNull();
    expect(cmp.openPr()).toBe(false);
    cmp.setIsolate(true);
    fixture.detectChanges();
    expect(openPrBox()?.checked).toBe(false); // it does not come back checked
  });

  it('saves openPr: true only together with the worktree', async () => {
    save.mockResolvedValue({ id: 'r1' });
    cmp.name.set('a'); cmp.promptText.set('b'); cmp.yoloAck.set(true);
    cmp.openPr.set(true);
    await cmp.submit();
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ isolate: true, openPr: true }));
    cmp.setIsolate(false);
    await cmp.submit();
    const last = save.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(last['isolate']).toBe(false);
    expect('openPr' in last).toBe(false);
  });

  it('editing a routine that opens PRs restores both checkboxes', () => {
    fixture.componentRef.setInput('routine', {
      id: 'r3', name: 'PRs', project: 'proj-a', schedule: { kind: 'daily', time: '07:00' },
      action: { kind: 'prompt', text: 'p' }, isolate: true, openPr: true, enabled: true, createdAt: 0, nextRunAt: 1,
    });
    fixture.detectChanges();
    expect(cmp.isolate()).toBe(true);
    expect(cmp.openPr()).toBe(true);
  });

  it('a routine saved before the option existed opens with the checkbox unchecked (keeps running in the checkout)', () => {
    fixture.componentRef.setInput('routine', {
      id: 'r1', name: 'Old', project: 'proj-a', schedule: { kind: 'daily', time: '07:00' },
      action: { kind: 'prompt', text: 'p' }, enabled: true, createdAt: 0, nextRunAt: 1,
    });
    fixture.detectChanges();
    expect(cmp.isolate()).toBe(false);
    fixture.componentRef.setInput('routine', {
      id: 'r2', name: 'New', project: 'proj-a', schedule: { kind: 'daily', time: '07:00' },
      action: { kind: 'prompt', text: 'p' }, isolate: true, enabled: true, createdAt: 0, nextRunAt: 1,
    });
    fixture.detectChanges();
    expect(cmp.isolate()).toBe(true);
  });

  it('editing does not ask for the yolo acknowledgement again', () => {
    fixture.componentRef.setInput('routine', {
      id: 'r1', name: 'N', project: 'proj-a', schedule: { kind: 'daily', time: '07:00' },
      action: { kind: 'prompt', text: 'p' }, enabled: true, createdAt: 0, nextRunAt: 1,
    });
    fixture.detectChanges();
    expect(cmp.editing()).toBe(true);
    expect(cmp.valid()).toBe(true);
    expect(el().querySelector('[data-testid="rf-yolo-ack"]')).toBeNull();
  });
});
