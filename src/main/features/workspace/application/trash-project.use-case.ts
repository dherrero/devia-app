import type { ProjectFileSystem } from '../domain/ports';
import type {
  ConfigRepository,
  ProjectRegistry,
  SessionStore,
  PinnedStore,
  StateStore,
  SddProjectPurger,
  RoutineProjectLifecycle,
} from '../../../shared/ports';
import { resolveInsideWorkspace } from '../../../shared/workspace-paths';
import { runningIn } from './follow-moved-project';
import { mainText } from '../../../shared/i18n/main-text';

/**
 * Move a project or folder to the OS trash. When trashing a folder we cascade:
 * stop Claude on every descendant, drop their persisted sessions and forget
 * their registry entries, otherwise child processes would survive pointing at
 * a directory that no longer exists. Also drops dangling pins.
 */
export class TrashProjectUseCase {
  constructor(private readonly deps: {
    config: ConfigRepository;
    fileSystem: ProjectFileSystem;
    projects: ProjectRegistry;
    sessions: SessionStore;
    pinned: PinnedStore;
    state: StateStore;
    sddPurger?: SddProjectPurger;
    /** S-86: routines of the trashed project (and its descendants) go with it. */
    routines?: RoutineProjectLifecycle;
    releaseProject?: (relPath: string) => void;
  }) {}

  async execute(projectPath: string): Promise<true> {
    const { abs, root } = resolveInsideWorkspace(this.deps.config, projectPath);
    if (abs === root) throw new Error(mainText('main.workspace.trashRoot'));
    if (!this.deps.fileSystem.exists(abs)) throw new Error(mainText('main.workspace.notFound', { path: abs }));

    const prefix = projectPath + '/';
    const affected = this.deps.projects.paths().filter(
      (k) => k === projectPath || k.startsWith(prefix),
    );
    // Runs under their own key (split panes, routines) are stopped too.
    const detached = runningIn(this.deps.projects, projectPath).filter((k) => !affected.includes(k));
    for (const key of [...affected, ...detached]) this.deps.projects.stopProject(key);
    this.deps.releaseProject?.(projectPath);

    // Trash first: if it fails, the project is still there and keeps everything.
    await this.deps.fileSystem.trash(abs);

    for (const key of affected) {
      this.deps.sessions.deleteProjectSessions(key);
      this.purgeSdd(key);
      this.deps.projects.delete(key);
    }
    // Always try to drop sessions for the trashed root too, even if it had
    // no registry entry (folder with no opened projects, project never run).
    this.deps.sessions.deleteProjectSessions(projectPath);
    this.purgeSdd(projectPath);
    for (const key of detached) this.deps.projects.delete(key);
    this.deps.pinned.removeMatching(projectPath);
    this.deps.routines?.projectTrashed(projectPath);

    this.deps.state.save();
    return true;
  }

  /** Resolve a workspace-relative project key to absolute and clear its
   *  SDD cache (kanban + bootstrap marker). Best-effort. */
  private purgeSdd(projectKey: string): void {
    if (!this.deps.sddPurger) return;
    try {
      const { abs } = resolveInsideWorkspace(this.deps.config, projectKey);
      this.deps.sddPurger.purge(abs);
    } catch {
      // path no longer resolvable / workspace unset — nothing to purge
    }
  }
}
