import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentInstructionsHealth } from '../../../../shared/domain/agent-instructions';
import { AgentInstructionsHealthService } from './agent-instructions-health.service';
import { AppStateService } from './app-state.service';
import { ElectronApiService } from './electron-api.service';

const big: AgentInstructionsHealth = { file: 'AGENTS.md', chars: 50_000, approxTokens: 12_500 };
const settle = async (): Promise<void> => {
  TestBed.tick();
  await Promise.resolve();
  await Promise.resolve();
};

describe('AgentInstructionsHealthService', () => {
  const project = signal<string | null>('a');
  const running = signal(false);
  let health: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    project.set('a');
    running.set(false);
    health = vi.fn(async () => big);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AppStateService, useValue: { selectedProject: project, isRunning: () => running() } },
        { provide: ElectronApiService, useValue: { agentInstructionsHealth: health } },
      ],
    });
  });

  it('loads the warning for the selected project', async () => {
    const service = TestBed.inject(AgentInstructionsHealthService);
    await settle();
    expect(health).toHaveBeenCalledWith('a');
    expect(service.warning()).toEqual(big);
  });

  it('clears it with no project or on IPC failure', async () => {
    const service = TestBed.inject(AgentInstructionsHealthService);
    await settle();
    project.set(null);
    await settle();
    expect(service.warning()).toBeNull();
    health.mockRejectedValue(new Error('nope'));
    project.set('b');
    await settle();
    expect(service.warning()).toBeNull();
  });

  it('drops a stale answer after the project changed', async () => {
    let answerA!: (v: AgentInstructionsHealth) => void;
    health.mockImplementation((p: string) =>
      p === 'a' ? new Promise((resolve) => (answerA = resolve)) : Promise.resolve(null));
    const service = TestBed.inject(AgentInstructionsHealthService);
    await settle();
    project.set('b');
    await settle();
    answerA(big);
    await settle();
    expect(service.warning()).toBeNull();
  });

  it('refreshes when the run ends and on window focus', async () => {
    TestBed.inject(AgentInstructionsHealthService);
    await settle();
    running.set(true);
    await settle();
    expect(health).toHaveBeenCalledTimes(1);
    running.set(false);
    await settle();
    expect(health).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(health).toHaveBeenCalledTimes(3);
  });
});
