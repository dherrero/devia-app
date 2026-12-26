import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { mainText } from '../i18n/main-text';

/**
 * Reading and replacing files that other people and other tools also edit.
 * A file that exists but cannot be understood is never treated as empty:
 * rewriting it would throw its content away.
 */
export type JsonRead =
  | { state: 'missing' }
  | { state: 'unreadable'; error: Error }
  | { state: 'invalid'; error: Error; text: string }
  | { state: 'ok'; value: unknown };

export class UnsafeFileError extends Error {
  constructor(readonly file: string, readonly reason: 'unreadable' | 'invalid' | 'outside') {
    super(mainText(`main.safeFile.${reason}`, { file }));
    this.name = 'UnsafeFileError';
  }
}

/** The text of a file, or null when it does not exist. Any other failure throws. */
export function readTextFile(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new UnsafeFileError(file, 'unreadable');
  }
}

export function readJsonFile(file: string): JsonRead {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    return e.code === 'ENOENT' ? { state: 'missing' } : { state: 'unreadable', error: e };
  }
  try {
    return { state: 'ok', value: JSON.parse(text.replace(/^\uFEFF/, '')) };
  } catch (error) {
    return { state: 'invalid', error: error as Error, text };
  }
}

/**
 * The object a JSON config holds; null when there is no file or it is blank.
 * Throws `UnsafeFileError` for anything else, so a writer aborts.
 */
export function readJsonObject(file: string): Record<string, unknown> | null {
  const read = readJsonFile(file);
  if (read.state === 'missing') return null;
  if (read.state === 'unreadable') throw new UnsafeFileError(file, 'unreadable');
  if (read.state === 'invalid') {
    if (read.text.trim() === '') return null;
    throw new UnsafeFileError(file, 'invalid');
  }
  const { value } = read;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new UnsafeFileError(file, 'invalid');
  }
  return value as Record<string, unknown>;
}

/** The file a write must land on: symlinks (also dangling ones) are followed, not replaced. */
function resolveTarget(file: string): string {
  let current = file;
  for (let hop = 0; hop < 40; hop++) {
    let link: string;
    try {
      link = fs.readlinkSync(current);
    } catch {
      return current;
    }
    current = path.resolve(path.dirname(current), link);
  }
  return current;
}

/** `target` with its symlinked folders resolved, also when its last parts do not exist yet. */
function realLocation(target: string): string {
  let existing = path.resolve(target);
  const missing: string[] = [];
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  return path.join(fs.realpathSync(existing), ...missing);
}

function isInside(target: string, root: string): boolean {
  const rel = path.relative(realLocation(root), realLocation(target));
  return rel !== '' && !rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel);
}

/**
 * Replaces a file in one step (temporary file + rename), keeping the mode it had.
 * `secret` makes it owner-only, for files that hold tokens.
 * `root` is required for files inside a project: a cloned repository can commit a
 * symlink, and the write must not follow it out of that folder.
 */
export function writeFileAtomic(file: string, data: string | Uint8Array, opts: { secret?: boolean; root?: string } = {}): void {
  const target = resolveTarget(file);
  if (opts.root !== undefined && !isInside(target, opts.root)) throw new UnsafeFileError(file, 'outside');
  let mode: number | undefined;
  try {
    mode = fs.statSync(target).mode & 0o777;
  } catch {
    // new file: the umask decides
  }
  if (opts.secret) mode = (mode ?? 0o600) & 0o700;

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', ...(mode !== undefined && { mode }) });
    if (mode !== undefined) fs.chmodSync(tmp, mode); // the umask may have narrowed it
    fs.renameSync(tmp, target);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

let setAsideListener: ((backup: string) => void) | null = null;
const unannounced: string[] = [];

/** Who tells the user about a file set aside; earlier ones are delivered at once. */
export function onFileSetAside(listener: (backup: string) => void): void {
  setAsideListener = listener;
  for (const backup of unannounced.splice(0)) listener(backup);
}

/**
 * Preserve a file that cannot be understood before something writes in its place.
 * `copy` leaves the original where it is. Never overwrites an earlier backup.
 */
export function setAsideCorrupt(file: string, opts: { copy?: boolean } = {}): string {
  let backup = `${file}.corrupt`;
  if (fs.existsSync(backup)) {
    if (opts.copy && fs.readFileSync(backup).equals(fs.readFileSync(file))) return backup;
    backup = `${file}.${Date.now()}.corrupt`;
  }
  if (opts.copy) {
    fs.copyFileSync(file, backup);
    fs.chmodSync(backup, 0o600); // the original may hold tokens
  }
  else fs.renameSync(file, backup);
  console.warn(`[persistence] malformed content preserved in ${backup}`);
  if (setAsideListener) setAsideListener(backup);
  else unannounced.push(backup);
  return backup;
}

/**
 * For Devia's own stores: null when there is no file, or when its content is not
 * usable (then it is set aside first). A file that cannot be read throws, so the
 * store neither caches an empty document nor writes over it.
 */
export function loadOwnJson<T>(file: string, parse: (value: unknown) => T | null): T | null {
  const read = readJsonFile(file);
  if (read.state === 'missing') return null;
  if (read.state === 'unreadable') throw new UnsafeFileError(file, 'unreadable');
  if (read.state === 'ok') {
    try {
      const parsed = parse(read.value);
      if (parsed !== null) return parsed;
    } catch {
      // wrong shape: set aside below
    }
  }
  setAsideCorrupt(file);
  return null;
}
