import type {
  KanbanBoard,
  KanbanSpec,
  KanbanTask,
} from '../../../../../shared/domain/kanban';
import type {
  ExportedTask,
  KanbanExportFile,
} from '../../../../../shared/domain/kanban-export';

export interface KanbanImportCounts {
  created: number;
  updated: number;
  skipped: number;
}

export interface KanbanImportSummary {
  specs: KanbanImportCounts;
  tasks: KanbanImportCounts;
  /** Dependencies that pointed to nothing known and were discarded. */
  droppedDependencies: number;
}

/**
 * Merge an export file into a board, by uuid (S-97). Pure: returns a new
 * board and never touches the one it receives.
 *
 * - Unknown uuid → created, with fresh local `S-n` / `T-n` ids.
 * - Known uuid, file newer (`updatedAt`) → fields overwritten, local id,
 *   position and spec kept.
 * - Known uuid, file not newer → fields untouched.
 * - Thread, subagent log and linked commits are always unioned (by
 *   message/invocation uuid, by sha), so nothing is ever lost.
 */
export function mergeKanbanExport(
  board: KanbanBoard,
  file: KanbanExportFile,
): { board: KanbanBoard; summary: KanbanImportSummary } {
  const next: KanbanBoard = structuredClone(board);
  const summary: KanbanImportSummary = {
    specs: { created: 0, updated: 0, skipped: 0 },
    tasks: { created: 0, updated: 0, skipped: 0 },
    droppedDependencies: 0,
  };

  // ── specs ──────────────────────────────────────────────────────
  for (const exp of file.specs) {
    const local = next.specs.find((s) => s.uuid === exp.uuid);
    if (!local) {
      const spec: KanbanSpec = { ...exp, id: `S-${next.nextSpecSeq}` };
      next.nextSpecSeq += 1;
      next.specs.push(spec);
      summary.specs.created += 1;
    } else if (exp.updatedAt > local.updatedAt) {
      local.title = exp.title;
      local.description = exp.description;
      local.updatedAt = exp.updatedAt;
      if (exp.archivedAt !== undefined) local.archivedAt = exp.archivedAt;
      else delete local.archivedAt;
      summary.specs.updated += 1;
    } else {
      summary.specs.skipped += 1;
    }
  }
  const specIdByUuid = new Map(next.specs.map((s) => [s.uuid, s.id]));

  // ── tasks: first allocate ids, so dependencies can point forward ──
  const localByUuid = new Map(next.tasks.map((t) => [t.uuid, t]));
  const idByUuid = new Map(next.tasks.map((t) => [t.uuid, t.id]));
  const incoming: Array<{ exp: ExportedTask; specId: string }> = [];
  for (const exp of file.tasks) {
    const specId = specIdByUuid.get(exp.specUuid);
    if (specId === undefined) {
      summary.tasks.skipped += 1;
      continue;
    }
    incoming.push({ exp, specId });
    if (!idByUuid.has(exp.uuid)) {
      idByUuid.set(exp.uuid, `T-${next.nextTaskSeq}`);
      next.nextTaskSeq += 1;
    }
  }

  const resolveDeps = (exp: ExportedTask): string[] => {
    const out: string[] = [];
    for (const u of exp.dependsOn) {
      const id = idByUuid.get(u);
      if (id === undefined) summary.droppedDependencies += 1;
      else out.push(id);
    }
    return out;
  };

  /** Fields that follow the file when it wins (never id/spec/position). */
  const applyState = (target: KanbanTask, exp: ExportedTask, deps: string[]): void => {
    target.title = exp.title;
    target.body = exp.body;
    target.column = exp.column;
    target.dependsOn = deps;
    setOpt(target, 'previousColumn', exp.previousColumn);
    setOpt(target, 'blockReason', exp.blockReason);
    setOpt(target, 'blockTarget', exp.blockTarget);
    setOpt(target, 'dueDate', exp.dueDate);
    setOpt(target, 'closingCommit', exp.closingCommit);
    setOpt(target, 'verification', exp.verification);
    setOpt(target, 'verificationStatus', exp.verificationStatus);
    setOpt(target, 'reviewReceipt', exp.reviewReceipt);
    target.updatedAt = exp.updatedAt;
    if (target.blockReason === 'dependency') {
      const mapped = target.blockTarget !== undefined ? idByUuid.get(target.blockTarget) : undefined;
      if (mapped !== undefined && deps.includes(mapped)) {
        target.blockTarget = mapped;
      } else if (deps.length > 0) {
        target.blockTarget = deps[0]!;
      } else {
        // Nothing left to wait for: free the task.
        target.column = target.previousColumn ?? 'todo';
        delete target.blockReason;
        delete target.blockTarget;
        delete target.previousColumn;
      }
    }
  };

  for (const { exp, specId } of incoming) {
    const deps = resolveDeps(exp);
    const local = localByUuid.get(exp.uuid);
    if (!local) {
      const { specUuid: _spec, ...rest } = exp;
      void _spec;
      const created: KanbanTask = {
        ...rest,
        id: idByUuid.get(exp.uuid)!,
        specId,
        dependsOn: [],
        sortIndex: next.tasks.length,
        thread: [...exp.thread].sort(byCreatedAt),
        subagentLog: [...exp.subagentLog],
        linkedCommits: [...exp.linkedCommits],
      };
      applyState(created, exp, deps);
      next.tasks.push(created);
      localByUuid.set(created.uuid, created);
      summary.tasks.created += 1;
      continue;
    }

    let changed = false;
    if (exp.updatedAt > local.updatedAt) {
      applyState(local, exp, deps);
      changed = true;
    }
    changed = unionByUuid(local.thread, exp.thread) || changed;
    local.thread.sort(byCreatedAt);
    changed = unionByUuid(local.subagentLog, exp.subagentLog) || changed;
    for (const sha of exp.linkedCommits) {
      if (!local.linkedCommits.includes(sha)) {
        local.linkedCommits.push(sha);
        changed = true;
      }
    }
    if (changed) summary.tasks.updated += 1;
    else summary.tasks.skipped += 1;
  }

  return { board: next, summary };
}

export function importChangedAnything(summary: KanbanImportSummary): boolean {
  return (
    summary.specs.created + summary.specs.updated +
      summary.tasks.created + summary.tasks.updated > 0
  );
}

// ─── helpers ──────────────────────────────────────────────────────

function byCreatedAt(a: { createdAt: number }, b: { createdAt: number }): number {
  return a.createdAt - b.createdAt;
}

/** Append the items of `from` whose uuid `into` lacks. Returns whether it added any. */
function unionByUuid<T extends { uuid: string }>(into: T[], from: ReadonlyArray<T>): boolean {
  const seen = new Set(into.map((x) => x.uuid));
  let added = false;
  for (const item of from) {
    if (seen.has(item.uuid)) continue;
    into.push(structuredClone(item));
    seen.add(item.uuid);
    added = true;
  }
  return added;
}

/** Assign an optional field, deleting it when the source has none. */
function setOpt<K extends keyof KanbanTask>(
  target: KanbanTask,
  key: K,
  value: KanbanTask[K] | undefined,
): void {
  if (value === undefined) delete target[key];
  else target[key] = value;
}
