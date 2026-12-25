import * as path from 'node:path';
import type { ProjectFileSystem } from '../domain/ports';
import type {
  ConfigRepository,
  ProjectRegistry,
  StateStore,
  PinnedStore,
  RoutineProjectLifecycle,
} from '../../../shared/ports';
import { resolveInsideWorkspace } from '../../../shared/workspace-paths';
import { followMovedProject, type ProjectDataMover } from './follow-moved-project';
import { mainText } from '../../../shared/i18n/main-text';

export class MoveProjectUseCase {
  constructor(private readonly deps: {
    config: ConfigRepository;
    fileSystem: ProjectFileSystem;
    projects: ProjectRegistry;
    state: StateStore;
    pinned: PinnedStore;
    projectData?: ProjectDataMover;
    /** S-86: routines follow the project to its new path. */
    routines?: RoutineProjectLifecycle;
  }) {}

  execute(sourcePath: string, targetFolderPath: string): string {
    const { abs: absFrom, root } = resolveInsideWorkspace(this.deps.config, sourcePath);
    if (absFrom === root) throw new Error(mainText('main.workspace.moveRoot'));
    if (!this.deps.fileSystem.exists(absFrom)) throw new Error(mainText('main.workspace.projectMissing'));

    const absTarget = targetFolderPath
      ? resolveInsideWorkspace(this.deps.config, targetFolderPath).abs
      : root;
    if (!this.deps.fileSystem.exists(absTarget)) throw new Error(mainText('main.workspace.targetMissing'));

    const leaf = path.basename(sourcePath);
    const newRel = targetFolderPath ? `${targetFolderPath}/${leaf}` : leaf;

    if (newRel === sourcePath) return newRel;

    const runningDescendants = this.findRunningDescendants(sourcePath);
    if (runningDescendants.length > 0) {
      throw new Error(mainText('main.workspace.busyProject'));
    }

    const { abs: absTo } = resolveInsideWorkspace(this.deps.config, newRel);
    if (this.deps.fileSystem.exists(absTo)) {
      throw new Error(mainText('main.workspace.nameTakenInTarget'));
    }

    this.deps.fileSystem.rename(absFrom, absTo);
    followMovedProject(this.deps, sourcePath, newRel);
    this.deps.state.save();

    return newRel;
  }

  private findRunningDescendants(projectPath: string): string[] {
    const prefix = projectPath + '/';
    const matches: string[] = [];
    for (const record of this.deps.projects.values()) {
      if (!record.isRunning) continue;
      if (record.name === projectPath || record.name.startsWith(prefix)) {
        matches.push(record.name);
      }
    }
    return matches;
  }
}
