import * as fs from 'node:fs';

import { buildKanbanExport } from '../../../../shared/domain/kanban-export';
import type { KanbanStore } from '../kanban/infrastructure/kanban-store';
import type { KanbanUseCase } from '../kanban/application/kanban.use-case';
import type { KanbanImportSummary } from '../kanban/application/kanban-import';

/** Hard cap on an import file (a board is small; this only stops accidents). */
export const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

/**
 * The only way a path reaches the filesystem: the user picks it in a
 * native dialog opened by the main process. The renderer never sends one.
 */
export interface FileDialogs {
  saveFile(opts: { defaultName: string }): Promise<string | null>;
  openFile(): Promise<string | null>;
}

export interface KanbanTransferDeps {
  store: KanbanStore;
  useCase: KanbanUseCase;
  dialogs: FileDialogs;
  maxBytes?: number;
  /**
   * Runs the synchronous board mutation of an import without board
   * notifications: tasks that are new to this board and already `done` or
   * blocked are history, not events (no OS notification, no checkpoint).
   */
  quiet?: <T>(projectAbs: string, fn: () => T) => T;
}

export type KanbanExportResult =
  | { ok: true; path: string; specs: number; tasks: number; droppedDependencies: number }
  | { ok: false; error: string };

export type KanbanImportResult =
  | { ok: true; summary: KanbanImportSummary }
  | { ok: false; error: string };

/** Export the whole board, or only the given local spec ids, to a file the user picks. */
export async function exportKanban(
  deps: KanbanTransferDeps,
  projectAbs: string,
  specIds?: string[],
): Promise<KanbanExportResult> {
  if (specIds !== undefined && specIds.length === 0) return { ok: false, error: 'nothing_selected' };

  // The MCP server runs out of process and may have written the file.
  deps.store.invalidate(projectAbs);
  const board = deps.store.load(projectAbs);
  const { file, droppedDependencies } = buildKanbanExport(board, specIds === undefined ? {} : { specIds });

  const target = await deps.dialogs.saveFile({ defaultName: suggestedName(projectAbs) });
  if (target === null) return { ok: false, error: 'cancelled' };
  try {
    fs.writeFileSync(target, JSON.stringify(file, null, 2), 'utf8');
  } catch {
    return { ok: false, error: 'write_failed' };
  }
  return {
    ok: true,
    path: target,
    specs: file.specs.length,
    tasks: file.tasks.length,
    droppedDependencies,
  };
}

/** Merge an export file the user picks into the board. Atomic and idempotent. */
export async function importKanban(
  deps: KanbanTransferDeps,
  projectAbs: string,
): Promise<KanbanImportResult> {
  const source = await deps.dialogs.openFile();
  if (source === null) return { ok: false, error: 'cancelled' };

  let text: string;
  try {
    if (fs.statSync(source).size > (deps.maxBytes ?? MAX_IMPORT_BYTES)) {
      return { ok: false, error: 'too_large' };
    }
    text = fs.readFileSync(source, 'utf8');
  } catch {
    return { ok: false, error: 'read_failed' };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'malformed' };
  }

  deps.store.invalidate(projectAbs);
  const run = () => deps.useCase.importExport(projectAbs, raw);
  return deps.quiet ? deps.quiet(projectAbs, run) : run();
}

function suggestedName(projectAbs: string): string {
  const parts = projectAbs.split(/[\\/]/).filter((p) => p.length > 0);
  const name = (parts[parts.length - 1] ?? 'project').replace(/[^A-Za-z0-9._-]+/g, '-');
  return `kanban-${name}-${new Date().toISOString().slice(0, 10)}.json`;
}
