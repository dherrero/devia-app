import * as fs from 'node:fs';
import { UnsafeFileError } from '../../../shared/persistence/safe-file';
import * as path from 'node:path';
import {
  MAX_RUNS_PER_ROUTINE,
  type Routine,
  type RoutineRun,
} from '../../../../shared/domain/routine';
import type { RoutineStore } from '../domain/ports';

interface Doc {
  version: 1;
  routines: Routine[];
  runs: RoutineRun[];
}

/**
 * Write `data` so a crash never leaves a half-written file: temp file in the
 * same directory, fsync, then rename over the target.
 */
function writeAtomic(file: string, data: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

/** `project` is `root` itself or lives under it (`root/…`); `ab` is not under `a`. */
function isUnder(project: string, root: string): boolean {
  return project === root || project.startsWith(root + '/');
}

/** Routines and their run history in one JSON document, flushed on every mutation. */
export class FsRoutineStore implements RoutineStore {
  private doc: Doc;

  private blocked = false;

  constructor(private readonly filePath: string) {
    this.doc = this.load();
  }

  listRoutines(): Routine[] {
    return this.doc.routines.map((r) => ({ ...r }));
  }

  saveRoutine(r: Routine): void {
    const i = this.doc.routines.findIndex((x) => x.id === r.id);
    if (i >= 0) this.doc.routines[i] = { ...r };
    else this.doc.routines.push({ ...r });
    this.flush();
  }

  deleteRoutine(id: string): void {
    this.doc.routines = this.doc.routines.filter((r) => r.id !== id);
    this.doc.runs = this.doc.runs.filter((r) => r.routineId !== id);
    this.flush();
  }

  listRuns(routineId: string): RoutineRun[] {
    return this.doc.runs
      .filter((r) => r.routineId === routineId)
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((r) => ({ ...r }));
  }

  saveRun(run: RoutineRun): void {
    const i = this.doc.runs.findIndex((x) => x.id === run.id);
    if (i >= 0) this.doc.runs[i] = { ...run };
    else this.doc.runs.push({ ...run });
    this.trim(run.routineId);
    this.flush();
  }

  renameProject(from: string, to: string): number {
    let changed = 0;
    this.doc.routines = this.doc.routines.map((r) => {
      if (!isUnder(r.project, from)) return r;
      changed++;
      return { ...r, project: to + r.project.slice(from.length) };
    });
    if (changed > 0) this.flush();
    return changed;
  }

  deleteProject(rel: string): number {
    const gone = new Set(this.doc.routines.filter((r) => isUnder(r.project, rel)).map((r) => r.id));
    if (gone.size === 0) return 0;
    this.doc.routines = this.doc.routines.filter((r) => !gone.has(r.id));
    this.doc.runs = this.doc.runs.filter((r) => !gone.has(r.routineId));
    this.flush();
    return gone.size;
  }

  private trim(routineId: string): void {
    const own = this.doc.runs
      .filter((r) => r.routineId === routineId)
      .sort((a, b) => b.startedAt - a.startedAt);
    if (own.length <= MAX_RUNS_PER_ROUTINE) return;
    const drop = new Set(own.slice(MAX_RUNS_PER_ROUTINE).map((r) => r.id));
    this.doc.runs = this.doc.runs.filter((r) => !drop.has(r.id));
  }

  private load(): Doc {
    const empty: Doc = { version: 1, routines: [], runs: [] };
    let raw: string;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
    } catch (error) {
      // Only "no file yet" may be written over. An unreadable one stays as it is: the
      // app still starts, and every change fails instead of replacing all routines.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.blocked = true;
      return empty;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<Doc>;
      return {
        version: 1,
        routines: Array.isArray(parsed.routines) ? parsed.routines : [],
        runs: Array.isArray(parsed.runs) ? parsed.runs : [],
      };
    } catch {
      try {
        fs.copyFileSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
      } catch {
        /* keeping the copy is best effort */
      }
      return empty;
    }
  }

  private flush(): void {
    if (this.blocked) throw new UnsafeFileError(this.filePath, 'unreadable');
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeAtomic(this.filePath, JSON.stringify(this.doc));
  }
}
