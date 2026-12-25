/** S-108: what Devia keeps for a project follows it, and nothing is dropped before the trash succeeds. */
import { describe, expect, it, vi } from 'vitest';
import { MoveProjectUseCase } from './move-project.use-case';
import { RenameFolderUseCase } from './rename-folder.use-case';
import { TrashProjectUseCase } from './trash-project.use-case';

function setup() {
  const saved: { verification?: unknown } = {
    verification: { projects: { '/ws/old': { mode: 'warn', commands: [] }, '/ws/older': { mode: 'warn', commands: [] } } },
  };
  let pins = ['old', 'old/api', 'older'];
  return {
    saved,
    pins: () => pins,
    deps: {
      config: {
        get: () => ({ workspaceRoot: '/ws', ...saved }),
        set: (patch: object) => Object.assign(saved, patch),
      } as never,
      fileSystem: {
        exists: (p: string) => p === '/ws/old' || p === '/ws/group',
        rename: vi.fn(),
        trash: vi.fn(async () => undefined),
      } as never,
      projects: {
        paths: () => ['old'], values: () => [][Symbol.iterator](),
        stopProject: vi.fn(), delete: vi.fn(), renamePrefix: vi.fn(),
      } as never,
      pinned: {
        list: () => pins,
        set: (next: string[]) => (pins = next),
        removeMatching: vi.fn(),
      } as never,
      state: { save: vi.fn() } as never,
      projectData: { moved: vi.fn() },
    },
  };
}

describe('renaming and moving', () => {
  it('rename takes data, pins and verification along', () => {
    const { deps, saved, pins } = setup();
    new RenameFolderUseCase({ ...deps, sessions: {} as never }).execute('old', 'new');

    expect(deps.projectData.moved).toHaveBeenCalledWith('old', 'new');
    expect(pins()).toEqual(['new', 'new/api', 'older']);
    expect(Object.keys((saved.verification as { projects: object }).projects)).toEqual(['/ws/new', '/ws/older']);
  });

  it('move does the same', () => {
    const { deps, pins } = setup();
    new MoveProjectUseCase(deps).execute('old', 'group');

    expect(deps.projectData.moved).toHaveBeenCalledWith('old', 'group/old');
    expect(pins()).toEqual(['group/old', 'group/old/api', 'older']);
  });

  it('still renames when the data cannot be carried over', () => {
    const { deps, pins } = setup();
    deps.projectData.moved.mockImplementation(() => { throw new Error('EACCES'); });

    expect(new MoveProjectUseCase(deps).execute('old', 'group')).toBe('group/old');
    expect(pins()).toEqual(['group/old', 'group/old/api', 'older']);
  });
});

describe('trashing', () => {
  it('drops nothing when the folder cannot go to the trash', async () => {
    const { deps } = setup();
    const sessions = { deleteProjectSessions: vi.fn() };
    const sddPurger = { purge: vi.fn() };
    (deps.fileSystem as unknown as { trash: () => Promise<void> }).trash = async () => { throw new Error('busy'); };

    await expect(new TrashProjectUseCase({ ...deps, sessions: sessions as never, sddPurger }).execute('old'))
      .rejects.toThrow('busy');

    expect(sessions.deleteProjectSessions).not.toHaveBeenCalled();
    expect(sddPurger.purge).not.toHaveBeenCalled();
    expect((deps.pinned as unknown as { removeMatching: unknown }).removeMatching).not.toHaveBeenCalled();
  });
});
