import { describe, expect, it, vi } from 'vitest';
import type { ConfigRepository } from '../../../shared/ports';
import type { BasesStore, ProjectFileSystem } from '../domain/ports';
import { NewFromBaseUseCase } from './new-from-base.use-case';

function build(config: { commitCoauthor?: boolean } = {}) {
  const fileSystem = {
    exists: vi.fn(() => false),
    mkdirRecursive: vi.fn(),
    gitInit: vi.fn(),
    gitCloneAndReinit: vi.fn(),
    applyBaseCopyEntry: vi.fn(),
    ensureAgentDefaults: vi.fn(),
    gitInitAndFirstCommit: vi.fn(),
  };
  const useCase = new NewFromBaseUseCase({
    config: { get: () => ({ workspaceRoot: '/ws', ...config }) } as unknown as ConfigRepository,
    fileSystem: fileSystem as unknown as ProjectFileSystem,
    bases: { read: () => ({ empty: {} }) } as unknown as BasesStore,
  });
  return { useCase, fileSystem };
}

describe('NewFromBaseUseCase paths (S-108 Z3-15)', () => {
  it.each([['../../x', ''], ['x', '../..'], ['a/b', ''], ['', ''], ['.hidden', '']])(
    'refuses name "%s" under "%s"',
    (name, parent) => {
      const { useCase, fileSystem } = build();
      expect(() => useCase.execute('empty', name, parent)).toThrow();
      expect(fileSystem.mkdirRecursive).not.toHaveBeenCalled();
    },
  );

  it('creates a project inside a workspace folder', () => {
    const { useCase } = build();
    expect(useCase.execute('empty', ' app ', 'group')).toEqual({ projectPath: 'group/app' });
  });
});

describe('NewFromBaseUseCase first commit (S-121)', () => {
  it.each([
    [{}, 'init from base\n\nCo-authored-by: Devia <contact@devia.rocks>'],
    [{ commitCoauthor: false }, 'init from base'],
  ])('with config %j commits as %j', (config, message) => {
    const { useCase, fileSystem } = build(config);
    useCase.execute('empty', 'app', '');
    expect(fileSystem.gitInitAndFirstCommit).toHaveBeenCalledWith(expect.any(String), message);
  });
});
