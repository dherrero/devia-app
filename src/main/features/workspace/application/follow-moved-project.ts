import type { ConfigRepository, PinnedStore, ProjectRegistry, RoutineProjectLifecycle } from '../../../shared/ports';
import { resolveInsideWorkspace } from '../../../shared/workspace-paths';

/** Data Devia keeps outside the project, in folders named after its path. */
export interface ProjectDataMover {
  moved(fromRel: string, toRel: string): void;
}

export interface FollowDeps {
  config: ConfigRepository;
  projects: ProjectRegistry;
  pinned: PinnedStore;
  routines?: RoutineProjectLifecycle;
  projectData?: ProjectDataMover;
}

/**
 * Everything keyed by the path of a renamed or moved folder, or of one under
 * it. The folder has already moved, so a failure here never undoes that.
 */
export function followMovedProject(deps: FollowDeps, fromRel: string, toRel: string): void {
  deps.projects.renamePrefix(fromRel, toRel);
  deps.routines?.projectMoved(fromRel, toRel);
  deps.pinned.set(deps.pinned.list().map((p) => rekey(p, fromRel, toRel, '/')));
  rekeyVerification(deps.config, fromRel, toRel);
  try {
    deps.projectData?.moved(fromRel, toRel);
  } catch (err) {
    console.warn('[workspace] project data not carried over:', (err as Error).message);
  }
}

/** Verification commands are keyed by absolute path. */
function rekeyVerification(config: ConfigRepository, fromRel: string, toRel: string): void {
  const projects = config.get().verification?.projects;
  if (!projects) return;
  const from = resolveInsideWorkspace(config, fromRel).abs;
  const to = resolveInsideWorkspace(config, toRel).abs;
  const entries = Object.entries(projects).map(([k, v]) => [rekey(k, from, to, k.includes('\\') ? '\\' : '/'), v] as const);
  if (entries.every(([k]) => k in projects)) return;
  config.set({ verification: { projects: Object.fromEntries(entries) } });
}

function rekey(key: string, from: string, to: string, separator: string): string {
  if (key === from) return to;
  return key.startsWith(from + separator) ? to + key.slice(from.length) : key;
}

/** Keys with a live run in the folder: its own, its subfolders' and runs under another key (panes, routines). */
export function runningIn(projects: ProjectRegistry, relPath: string): string[] {
  const inside = (p: string): boolean => p === relPath || p.startsWith(`${relPath}/`);
  return [...projects.values()]
    .filter((r) => r.isRunning && (inside(r.name) || (r.baseProject !== undefined && inside(r.baseProject))))
    .map((r) => r.name);
}
