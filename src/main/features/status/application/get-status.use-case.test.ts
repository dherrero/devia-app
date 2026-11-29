import { describe, expect, it } from 'vitest';
import { GetStatusUseCase } from './get-status.use-case';
import type { GitInspector, ProjectRegistry } from '../../../shared/ports';

const record = (name: string, isRunning = false) => ({ name, isRunning, newSession: true });

function useCase(names: string[], exists?: (n: string) => boolean): GetStatusUseCase {
  const registry = { values: () => names.map((n) => record(n))[Symbol.iterator]() } as unknown as ProjectRegistry;
  const git = { info: () => null } as unknown as GitInspector;
  return new GetStatusUseCase({ registry, git, ...(exists && { exists }) });
}

describe('GetStatusUseCase (T-696)', () => {
  it('lists only live projects: not a deleted folder nor a closed split pane key', () => {
    const live = new Set(['tienda-qa', 'vacio-qa']);
    const status = useCase(
      ['tienda-qa', 'vacio-qa', 'proyecto-borrable', '2ce86c15-1940-4624-839f-74d3edbb3e66'],
      (n) => live.has(n),
    ).execute();
    expect(status.projects.map((p) => p.name)).toEqual(['tienda-qa', 'vacio-qa']);
  });

  it('lists everything when no existence check is wired', () => {
    expect(useCase(['a', 'b']).execute().projects).toHaveLength(2);
  });

  it('still counts a running split pane as a running agent', () => {
    const registry = { values: () => [record('tienda-qa'), record('pane-key', true)][Symbol.iterator]() } as unknown as ProjectRegistry;
    const status = new GetStatusUseCase({ registry, git: { info: () => null } as unknown as GitInspector, exists: (n) => n === 'tienda-qa' }).execute();
    expect(status.projects.map((p) => p.name)).toEqual(['tienda-qa']);
    expect(status.runningCount).toBe(1);
  });
});
