import type {
  KanbanBoard,
  KanbanColumn,
  KanbanSpec,
  KanbanTask,
} from './kanban';
import { isKanbanColumn } from './kanban';

/**
 * Portable kanban export (S-97). Everything is keyed by `uuid`; the local
 * `S-n` / `T-n` ids never leave the project, so the file can be merged
 * into any other board (and, later, synced).
 */

export const KANBAN_EXPORT_FORMAT = 'devia-kanban-export';
export const KANBAN_EXPORT_VERSION = 1;

/** A spec on the wire: the local `id` is dropped, `uuid` is the identity. */
export type ExportedSpec = Omit<KanbanSpec, 'id'>;

/** A task on the wire: references are uuids, the local ids are dropped. */
export type ExportedTask = Omit<KanbanTask, 'id' | 'specId'> & {
  /** `uuid` of the owning spec (must be in the same file). */
  specUuid: string;
};

export interface KanbanExportFile {
  format: typeof KANBAN_EXPORT_FORMAT;
  version: typeof KANBAN_EXPORT_VERSION;
  exportedAt: number;
  /** Folder name of the project it came from (informational). */
  sourceProject: string;
  specs: ExportedSpec[];
  tasks: ExportedTask[];
}

export interface BuildExportOptions {
  /** Local spec ids (`S-n`) to export. Omit for the whole board. */
  specIds?: string[];
  now?: number;
}

export function buildKanbanExport(
  board: KanbanBoard,
  opts: BuildExportOptions = {},
): { file: KanbanExportFile; droppedDependencies: number } {
  const wanted = opts.specIds === undefined ? null : new Set(opts.specIds);
  const specs = board.specs.filter((s) => wanted === null || wanted.has(s.id));
  const specIds = new Set(specs.map((s) => s.id));
  const tasks = board.tasks.filter((t) => specIds.has(t.specId));

  const uuidByTaskId = new Map(tasks.map((t) => [t.id, t.uuid]));
  const specUuidById = new Map(specs.map((s) => [s.id, s.uuid]));
  let dropped = 0;

  const exportedTasks = tasks.map((t): ExportedTask => {
    const { id: _id, specId, dependsOn, ...rest } = t;
    void _id;
    const keptDeps: string[] = [];
    for (const dep of dependsOn) {
      const u = uuidByTaskId.get(dep);
      if (u === undefined) dropped += 1;
      else keptDeps.push(u);
    }
    const out: ExportedTask = {
      ...rest,
      specUuid: specUuidById.get(specId) ?? '',
      dependsOn: keptDeps,
    };
    if (rest.blockReason === 'dependency' && rest.blockTarget !== undefined) {
      const target = uuidByTaskId.get(rest.blockTarget);
      if (target !== undefined && keptDeps.includes(target)) {
        out.blockTarget = target;
      } else if (keptDeps.length > 0) {
        out.blockTarget = keptDeps[0]!;
      } else {
        // The only thing it waited for stayed behind: free the task.
        out.column = (rest.previousColumn ?? 'todo') as KanbanColumn;
        delete out.blockReason;
        delete out.blockTarget;
        delete out.previousColumn;
      }
    }
    return out;
  });

  const exportedSpecs = specs.map((s): ExportedSpec => {
    const { id: _id, ...rest } = s;
    void _id;
    return rest;
  });

  return {
    file: {
      format: KANBAN_EXPORT_FORMAT,
      version: KANBAN_EXPORT_VERSION,
      exportedAt: opts.now ?? Date.now(),
      sourceProject: baseName(board.projectPath),
      specs: exportedSpecs,
      tasks: exportedTasks,
    },
    droppedDependencies: dropped,
  };
}

export type ParseExportError = 'not_an_export' | 'unsupported_version' | 'malformed';

export function parseKanbanExport(
  raw: unknown,
): { ok: true; file: KanbanExportFile } | { ok: false; error: ParseExportError } {
  if (!isObj(raw) || raw['format'] !== KANBAN_EXPORT_FORMAT) {
    return { ok: false, error: 'not_an_export' };
  }
  if (raw['version'] !== KANBAN_EXPORT_VERSION) {
    return { ok: false, error: 'unsupported_version' };
  }
  const specs = raw['specs'];
  const tasks = raw['tasks'];
  if (!Array.isArray(specs) || !Array.isArray(tasks)) return { ok: false, error: 'malformed' };
  if (typeof raw['exportedAt'] !== 'number') return { ok: false, error: 'malformed' };
  if (!specs.every(isExportedSpec) || !tasks.every(isExportedTask)) {
    return { ok: false, error: 'malformed' };
  }
  return { ok: true, file: raw as unknown as KanbanExportFile };
}

// ─── validation helpers ───────────────────────────────────────────

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function nonEmpty(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isExportedSpec(v: unknown): boolean {
  return (
    isObj(v) &&
    nonEmpty(v['uuid']) &&
    typeof v['title'] === 'string' &&
    typeof v['description'] === 'string' &&
    typeof v['createdAt'] === 'number' &&
    typeof v['updatedAt'] === 'number'
  );
}

function isExportedTask(v: unknown): boolean {
  return (
    isObj(v) &&
    nonEmpty(v['uuid']) &&
    nonEmpty(v['specUuid']) &&
    typeof v['title'] === 'string' &&
    typeof v['body'] === 'string' &&
    isKanbanColumn(v['column']) &&
    Array.isArray(v['dependsOn']) &&
    v['dependsOn'].every((d) => typeof d === 'string') &&
    Array.isArray(v['linkedCommits']) &&
    Array.isArray(v['thread']) &&
    v['thread'].every((m) => isObj(m) && nonEmpty(m['uuid'])) &&
    Array.isArray(v['subagentLog']) &&
    v['subagentLog'].every((m) => isObj(m) && nonEmpty(m['uuid'])) &&
    typeof v['sortIndex'] === 'number' &&
    typeof v['createdAt'] === 'number' &&
    typeof v['updatedAt'] === 'number'
  );
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/).filter((x) => x.length > 0);
  return parts[parts.length - 1] ?? p;
}
