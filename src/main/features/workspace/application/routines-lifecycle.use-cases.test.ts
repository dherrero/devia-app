import { describe, expect, it, vi } from 'vitest';
import type { RoutineProjectLifecycle } from '../../../shared/ports';
import { MoveProjectUseCase } from './move-project.use-case';
import { RenameFolderUseCase } from './rename-folder.use-case';
import { TrashProjectUseCase } from './trash-project.use-case';

const config = { get: () => ({ workspaceRoot: '/ws' }) } as never;

function fileSystem(existing: string[]) {
  return {
    exists: (p: string) => existing.includes(p),
    rename: vi.fn(),
    trash: vi.fn(async () => undefined),
  } as never;
}

const projects = (paths: string[] = []) =>
  ({
    paths: () => paths,
    values: () => [][Symbol.iterator](),
    stopProject: vi.fn(),
    delete: vi.fn(),
    renamePrefix: vi.fn(),
  }) as never;

const lifecycle = (): RoutineProjectLifecycle => ({ projectTrashed: vi.fn(), projectMoved: vi.fn() });
const state = { save: vi.fn() } as never;
const pinned = { list: () => [], set: vi.fn() } as never;

describe('workspace use cases tell the routines about project changes (S-86)', () => {
  it('trash: once, with the trashed project path', async () => {
    const routines = lifecycle();
    const uc = new TrashProjectUseCase({
      config, fileSystem: fileSystem(['/ws/app']), projects: projects(['app', 'app/sub']),
      sessions: { deleteProjectSessions: vi.fn() } as never,
      pinned: { removeMatching: vi.fn() } as never, state, routines,
    });
    await uc.execute('app');
    expect(routines.projectTrashed).toHaveBeenCalledTimes(1);
    expect(routines.projectTrashed).toHaveBeenCalledWith('app');
  });

  it('move: once, from the old path to the new one', () => {
    const routines = lifecycle();
    const uc = new MoveProjectUseCase({
      config, fileSystem: fileSystem(['/ws/app', '/ws/folder']), projects: projects(), state, routines, pinned,
    });
    expect(uc.execute('app', 'folder')).toBe('folder/app');
    expect(routines.projectMoved).toHaveBeenCalledWith('app', 'folder/app');
    expect(routines.projectMoved).toHaveBeenCalledTimes(1);
  });

  it('rename folder: once, from the old path to the new one', () => {
    const routines = lifecycle();
    const uc = new RenameFolderUseCase({
      config, fileSystem: fileSystem(['/ws/old']), projects: projects(),
      sessions: {} as never, state, routines, pinned,
    });
    expect(uc.execute('old', 'renamed')).toBe('renamed');
    expect(routines.projectMoved).toHaveBeenCalledWith('old', 'renamed');
  });

  it('nothing is called (and nothing breaks) when no lifecycle is bound', async () => {
    const uc = new MoveProjectUseCase({
      config, fileSystem: fileSystem(['/ws/app', '/ws/folder']), projects: projects(), state, pinned,
    });
    expect(uc.execute('app', 'folder')).toBe('folder/app');
  });
});
