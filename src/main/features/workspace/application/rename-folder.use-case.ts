import * as path from 'node:path';
import type { ProjectFileSystem } from '../domain/ports';
import type {
  ConfigRepository,
  ProjectRegistry,
  SessionStore,
  StateStore,
  PinnedStore,
  RoutineProjectLifecycle,
} from '../../../shared/ports';
import {
  resolveInsideWorkspace,
  validateLeafName,
} from '../../../shared/workspace-paths';
import { followMovedProject, type ProjectDataMover } from './follow-moved-project';
import { mainText } from '../../../shared/i18n/main-text';

/**
 * Renames a folder (or any project directory). Refuses if any descendant
 * project is running — the user must stop them first, otherwise we'd leak
 * child processes pointing at a path that no longer exists. Migrates the
 * project registry keys, sessions, board, memory, pins and verification
 * commands so they remain reachable under the new path.
 */
export class RenameFolderUseCase {
  constructor(private readonly deps: {
    config: ConfigRepository;
    fileSystem: ProjectFileSystem;
    projects: ProjectRegistry;
    sessions: SessionStore;
    state: StateStore;
    pinned: PinnedStore;
    projectData?: ProjectDataMover;
    /** S-86: routines of the folder's projects follow the new path. */
    routines?: RoutineProjectLifecycle;
  }) {}

  execute(folderPath: string, newName: string): string {
    const leaf = validateLeafName(newName);
    const { abs: absFrom, root } = resolveInsideWorkspace(this.deps.config, folderPath);
    if (absFrom === root) throw new Error(mainText('main.workspace.renameRoot'));
    if (!this.deps.fileSystem.exists(absFrom)) throw new Error(mainText('main.workspace.folderMissing'));

    const parentRel = path.dirname(folderPath);
    const newRel = parentRel === '.' ? leaf : `${parentRel}/${leaf}`;

    const runningDescendants = this.findRunningDescendants(folderPath);
    if (runningDescendants.length > 0) {
      throw new Error(mainText('main.workspace.busyFolder'));
    }

    const { abs: absTo } = resolveInsideWorkspace(this.deps.config, newRel);
    if (absTo === absFrom) return newRel;
    if (this.deps.fileSystem.exists(absTo)) {
      throw new Error(mainText('main.workspace.folderExists'));
    }

    this.deps.fileSystem.rename(absFrom, absTo);
    followMovedProject(this.deps, folderPath, newRel);
    this.deps.state.save();

    return newRel;
  }

  private findRunningDescendants(folderPath: string): string[] {
    const prefix = folderPath + '/';
    const matches: string[] = [];
    for (const record of this.deps.projects.values()) {
      if (!record.isRunning) continue;
      if (record.name === folderPath || record.name.startsWith(prefix)) {
        matches.push(record.name);
      }
    }
    return matches;
  }
}
