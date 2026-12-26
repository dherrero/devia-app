import * as fs from 'node:fs';
import { loadOwnJson, setAsideCorrupt, writeFileAtomic } from '../../../shared/persistence/safe-file';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { ConfigRepository, SessionRetentionStore, SessionStore, StoredSessionRef } from '../../../shared/ports';
import { writeJsonAtomic } from '../../../shared/ui-rendezvous';
import type { PersistedSession } from '../../../../shared/domain/session';
import { parsePersistedSession } from '../../../../shared/domain/session';
import type { SessionStats, StatsSourceMessage } from '../../../../shared/domain/session-stats';
import { buildSessionStats } from '../../../../shared/domain/session-stats';
import { projectKey } from '../../../shared/project-key';

/** A session file younger than this may be mid-write (writes are not atomic): never quarantine it. */
const QUARANTINE_MIN_AGE_MS = 30_000;
/** Suffix of an unreadable session set aside. It no longer matches `session-*.json`, so it stops being listed and re-parsed, but the user can still recover it. */
export const CORRUPT_SUFFIX = '.corrupt';

/** Safe inside a file name; not only UUIDs, other agents have their own shapes. */
const FILE_ID_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Layout (mirrors `~/.claude/projects`):
 *
 *   ~/.devia-app/projects/
 *     -home-dherr-repos-myApp/
 *       session-<uuid>.json
 *
 * The directory name is the project's absolute path with `/` → `-`.
 * Each session = one JSON file with id, timestamps and message array. The
 * renderer is the source of truth for the messages; main writes what's
 * pushed via IPC and loads on demand.
 */
const SESSION_FILE_RE = /^session-(.+)\.json$/;
/** Costs of sessions deleted by cleanup, so the all-time total never drops. */
const STATS_ARCHIVE = 'session-stats-archive.json';

function statsOf(session: PersistedSession): SessionStats | null {
  if (session.stats) return session.stats;
  if (session.messages.length === 0) return null;
  return buildSessionStats({
    messages: session.messages as StatsSourceMessage[],
    fallbackAgentId: 'unknown',
    now: session.updatedAt,
  });
}

export class FsSessionStore implements SessionStore, SessionRetentionStore {
  constructor(private readonly config: ConfigRepository) {}

  /** Sessions that exist but could not be read; a save moves them aside first. */
  private readonly unread = new Set<string>();

  private projectsRoot(): string {
    const dir = path.join(this.config.deviaDir(), 'projects');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private projectDir(projectPath: string): string | null {
    const { workspaceRoot } = this.config.get();
    if (!workspaceRoot) return null;
    // path.resolve normalises trailing slashes, mixed separators, and `.` / `..`
    // so the directory key is always the same regardless of how the caller
    // constructed the path string.
    const abs = path.resolve(workspaceRoot, projectPath);
    const dir = path.join(this.projectsRoot(), projectKey(abs));
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private sessionFile(projectPath: string, sessionId: string): string | null {
    // The id may come from the content of an imported transcript.
    if (!FILE_ID_RE.test(sessionId)) return null;
    const dir = this.projectDir(projectPath);
    return dir ? path.join(dir, `session-${sessionId}.json`) : null;
  }

  newSessionId(): string {
    return crypto.randomUUID();
  }

  isValidSessionId(id: string | null | undefined): id is string {
    return typeof id === 'string' && UUID_RE.test(id);
  }

  save(projectPath: string, session: PersistedSession): void {
    if (parsePersistedSession(session) === null) {
      throw new Error(`Invalid PersistedSession: missing required fields on session "${session.id}"`);
    }
    if (!FILE_ID_RE.test(session.id)) throw new Error('Invalid session id');
    const file = this.sessionFile(projectPath, session.id);
    if (!file) return;
    // Throws on failure: the caller must know the history was not stored.
    if (this.unread.has(file) && fs.existsSync(file)) setAsideCorrupt(file);
    this.unread.delete(file);
    writeFileAtomic(file, JSON.stringify(session, null, 2));
  }

  load(projectPath: string, sessionId: string): PersistedSession | null {
    const file = this.sessionFile(projectPath, sessionId);
    if (!file) return null;
    try {
      // The mark stays: a later good read does not mean the thread on screen has this history.
      return loadOwnJson(file, parsePersistedSession);
    } catch (error) {
      console.warn('[sessions] load failed:', (error as Error).message);
      this.unread.add(file);
      return null;
    }
  }

  list(projectPath: string): PersistedSession[] {
    const dir = this.projectDir(projectPath);
    if (!dir) return [];
    try {
      return fs.readdirSync(dir)
        .filter((f) => f.startsWith('session-') && f.endsWith('.json'))
        .map((f): PersistedSession | null => {
          const file = path.join(dir, f);
          // A file we could not READ (EACCES, EBUSY: antivirus, sync tools) is not corrupt: leave it.
          let raw: string;
          try {
            raw = fs.readFileSync(file, 'utf8');
          } catch {
            return null;
          }
          let parsed: PersistedSession | null = null;
          try {
            parsed = parsePersistedSession(JSON.parse(raw));
          } catch {
            parsed = null;
          }
          if (parsed === null) this.quarantine(file);
          return parsed;
        })
        .filter((s): s is PersistedSession => s !== null)
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    } catch {
      return [];
    }
  }

  /**
   * T-685: an unreadable session (truncated, empty, wrong types) used to vanish from the
   * list silently, so the user "lost" a conversation with no trace. Set it aside as
   * `<name>.corrupt` (never deleted) and say so in the log.
   */
  private quarantine(file: string): void {
    try {
      if (Date.now() - fs.statSync(file).mtimeMs < QUARANTINE_MIN_AGE_MS) return;
      fs.renameSync(file, `${file}${CORRUPT_SUFFIX}`);
      console.warn(`[sessions] unreadable session moved aside: ${file}${CORRUPT_SUFFIX}`);
    } catch {
      /* best effort: the file stays where it is */
    }
  }

  deleteOne(projectPath: string, sessionId: string): void {
    const file = this.sessionFile(projectPath, sessionId);
    if (!file) return;
    try { fs.unlinkSync(file); } catch { /* swallow */ }
  }

  deleteProjectSessions(projectPath: string): void {
    const dir = this.projectDir(projectPath);
    if (!dir) return;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* swallow */ }
  }

  collectAllStats(): SessionStats[] {
    const out: SessionStats[] = [];
    const onDisk = new Set<string>();
    for (const ref of this.listStored()) {
      onDisk.add(ref.sessionId);
      const found = this.readStored(ref);
      try {
        const stats = found && statsOf(found.session);
        if (stats) out.push(stats);
      } catch { /* skip malformed session */ }
    }
    for (const [sessionId, stats] of Object.entries(this.readStatsArchive() ?? {})) {
      if (!onDisk.has(sessionId)) out.push(stats);
    }
    return out;
  }

  listStored(): StoredSessionRef[] {
    const root = this.projectsRoot();
    const out: StoredSessionRef[] = [];
    let dirs: fs.Dirent[];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
    for (const dir of dirs) {
      // Dirent checks are lstat-based: symlinked folders and files are skipped.
      if (!dir.isDirectory()) continue;
      let files: fs.Dirent[];
      try { files = fs.readdirSync(path.join(root, dir.name), { withFileTypes: true }); } catch { continue; }
      for (const file of files) {
        const sessionId = SESSION_FILE_RE.exec(file.name)?.[1];
        if (file.isFile() && this.isValidSessionId(sessionId)) out.push({ projectDir: dir.name, sessionId });
      }
    }
    return out;
  }

  inspectStored(ref: StoredSessionRef): { lastUsedAt: number } | null {
    const found = this.readStored(ref);
    return found ? { lastUsedAt: Math.max(found.session.updatedAt, found.mtimeMs) } : null;
  }

  deleteStored(ref: StoredSessionRef): boolean {
    const found = this.readStored(ref);
    if (!found) return false;
    try {
      const stats = statsOf(found.session);
      if (stats) {
        const archive = this.readStatsArchive();
        if (!archive) return false;
        writeJsonAtomic(this.statsArchiveFile(), { ...archive, [ref.sessionId]: stats });
      }
      fs.unlinkSync(found.file);
      return true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[sessions] could not delete ${found.file}: ${message}`);
      return false;
    }
  }

  private readStored(ref: StoredSessionRef): { file: string; session: PersistedSession; mtimeMs: number } | null {
    const { projectDir, sessionId } = ref;
    if (!projectDir || projectDir === '.' || projectDir === '..' || path.basename(projectDir) !== projectDir) return null;
    if (!this.isValidSessionId(sessionId)) return null;
    const dir = path.join(this.projectsRoot(), projectDir);
    const file = path.join(dir, `session-${sessionId}.json`);
    try {
      const stat = fs.lstatSync(file);
      if (!fs.lstatSync(dir).isDirectory() || !stat.isFile()) return null;
      const session = parsePersistedSession(JSON.parse(fs.readFileSync(file, 'utf8')));
      return session ? { file, session, mtimeMs: stat.mtimeMs } : null;
    } catch {
      return null;
    }
  }

  private statsArchiveFile(): string {
    return path.join(this.config.deviaDir(), STATS_ARCHIVE);
  }

  /** `{}` when there is none yet, `null` when it exists but cannot be trusted. */
  private readStatsArchive(): Record<string, SessionStats> | null {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.statsArchiveFile(), 'utf8'));
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, SessionStats>)
        : null;
    } catch (err: unknown) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null;
    }
  }
}
