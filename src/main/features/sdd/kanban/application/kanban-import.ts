import type {
  KanbanBoard,
  KanbanSpec,
  KanbanTask,
  SubagentInvocation,
  ThreadMessage,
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
 * - Thread, subagent log and linked commits are always unioned by uuid
 *   (and sha), so nothing is ever lost.
 *
 * The file is untrusted: every entity is rebuilt field by field (no spread
 * of the file's objects), and verification / review receipts are NOT
 * imported, because they vouch for a commit of another repository.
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
      const spec: KanbanSpec = {
        id: `S-${next.nextSpecSeq}`,
        uuid: exp.uuid,
        title: exp.title,
        description: exp.description,
        createdAt: exp.createdAt,
        updatedAt: exp.updatedAt,
        ...(exp.archivedAt !== undefined && { archivedAt: exp.archivedAt }),
      };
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

  /** Dependencies as local ids; unknown ones and self-references are discarded. */
  const resolveDeps = (exp: ExportedTask): { deps: string[]; dropped: number } => {
    const deps: string[] = [];
    let dropped = 0;
    for (const u of exp.dependsOn) {
      const id = idByUuid.get(u);
      if (u === exp.uuid) continue;
      if (id === undefined) dropped += 1;
      else if (!deps.includes(id)) deps.push(id);
    }
    return { deps, dropped };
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
    target.updatedAt = exp.updatedAt;
  };

  const touched: KanbanTask[] = [];
  for (const { exp, specId } of incoming) {
    const { deps, dropped } = resolveDeps(exp);
    const local = localByUuid.get(exp.uuid);
    if (!local) {
      const created: KanbanTask = {
        id: idByUuid.get(exp.uuid)!,
        uuid: exp.uuid,
        specId,
        title: exp.title,
        body: exp.body,
        column: exp.column,
        dependsOn: deps,
        sortIndex: next.tasks.length,
        linkedCommits: [...new Set(exp.linkedCommits)],
        thread: [],
        subagentLog: [],
        createdAt: exp.createdAt,
        updatedAt: exp.updatedAt,
      };
      applyState(created, exp, deps);
      unionByUuid(created.thread, exp.thread.map(cleanMessage));
      created.thread.sort(byCreatedAt);
      unionByUuid(created.subagentLog, exp.subagentLog.map(cleanInvocation));
      next.tasks.push(created);
      localByUuid.set(created.uuid, created);
      touched.push(created);
      summary.droppedDependencies += dropped;
      summary.tasks.created += 1;
      continue;
    }

    let changed = false;
    if (exp.updatedAt > local.updatedAt) {
      applyState(local, exp, deps);
      summary.droppedDependencies += dropped;
      touched.push(local);
      changed = true;
    }
    changed = unionByUuid(local.thread, exp.thread.map(cleanMessage)) || changed;
    local.thread.sort(byCreatedAt);
    changed = unionByUuid(local.subagentLog, exp.subagentLog.map(cleanInvocation)) || changed;
    for (const sha of exp.linkedCommits) {
      if (!local.linkedCommits.includes(sha)) {
        local.linkedCommits.push(sha);
        changed = true;
      }
    }
    if (changed) summary.tasks.updated += 1;
    else summary.tasks.skipped += 1;
  }

  // The file says what a task waited for in ITS board; what counts here is
  // what is still open in THIS one (a dependency may already be done).
  const byId = new Map(next.tasks.map((t) => [t.id, t]));
  for (const t of touched) reconcileDependencyBlock(t, byId);

  return { board: next, summary };
}

export function importChangedAnything(summary: KanbanImportSummary): boolean {
  return (
    summary.specs.created + summary.specs.updated +
      summary.tasks.created + summary.tasks.updated > 0
  );
}

// ─── helpers ──────────────────────────────────────────────────────

/** Keep a dependency block pointing at an OPEN dependency, or free the task. */
function reconcileDependencyBlock(task: KanbanTask, byId: ReadonlyMap<string, KanbanTask>): void {
  if (task.blockReason !== 'dependency') return;
  const open = task.dependsOn.filter((id) => byId.get(id)?.column !== 'done');
  const first = open[0];
  if (first !== undefined) {
    task.blockTarget = task.blockTarget !== undefined && open.includes(task.blockTarget) ? task.blockTarget : first;
    return;
  }
  task.column = task.previousColumn ?? 'todo';
  delete task.blockReason;
  delete task.blockTarget;
  delete task.previousColumn;
}

function cleanMessage(m: ThreadMessage): ThreadMessage {
  return {
    id: m.id ?? m.uuid,
    uuid: m.uuid,
    author: m.author,
    body: m.body,
    ...(m.systemParams !== undefined && { systemParams: cleanParams(m.systemParams) }),
    ...(m.systemEvent !== undefined && { systemEvent: m.systemEvent }),
    createdAt: m.createdAt,
    read: m.read === true,
  };
}

function cleanParams(p: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (p !== null && typeof p === 'object') {
    for (const [k, v] of Object.entries(p)) {
      if (typeof v === 'string') out[k] = v;
    }
  }
  return out;
}

function cleanInvocation(i: SubagentInvocation): SubagentInvocation {
  return {
    id: i.id ?? i.uuid,
    uuid: i.uuid,
    subagentName: i.subagentName,
    summary: i.summary,
    invokedAt: i.invokedAt,
    ...(typeof i.returnedAt === 'number' && { returnedAt: i.returnedAt }),
  };
}

function byCreatedAt(a: { createdAt: number }, b: { createdAt: number }): number {
  return a.createdAt - b.createdAt;
}

/** Append the items of `from` whose uuid `into` lacks. Returns whether it added any. */
function unionByUuid<T extends { uuid: string }>(into: T[], from: ReadonlyArray<T>): boolean {
  const seen = new Set(into.map((x) => x.uuid));
  let added = false;
  for (const item of from) {
    if (seen.has(item.uuid)) continue;
    into.push(item);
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
