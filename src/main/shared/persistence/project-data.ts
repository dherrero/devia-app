import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * `<deviaDir>/projects/<key>/` holds what Devia keeps for one project. The keys
 * folded from paths collide (`my-app` / `my_app`, `a-b/c` / `a/b-c`), so each
 * folder records its owner; a second project on the same key gets a suffixed
 * folder, starting as a copy of what both used to share.
 */
const OWNER_FILE = 'project.json';
/** Deep enough for folders of projects; the walk only looks for data to carry over. */
const MAX_DEPTH = 5;

export function projectDataDir(deviaDir: string, key: string, projectPath: string): string {
  const abs = path.resolve(projectPath);
  const shared = path.join(deviaDir, 'projects', key);
  const owner = readOwner(shared);
  if (owner !== null && !sameFolder(owner, abs) && fs.existsSync(owner)) {
    const own = `${shared}-${createHash('sha256').update(abs).digest('hex').slice(0, 8)}`;
    if (!fs.existsSync(own)) {
      fs.cpSync(shared, own, { recursive: true, filter: (src) => path.basename(src) !== OWNER_FILE });
      writeOwner(own, abs);
    }
    return own;
  }
  fs.mkdirSync(shared, { recursive: true });
  if (owner === null || !sameFolder(owner, abs)) writeOwner(shared, abs);
  return shared;
}

/**
 * Carries the data of `fromRel`, and of every folder under it, to `toRel`.
 * Call it after the folder itself has been renamed. `keys` are the schemes
 * folders are named with.
 */
export function relocateProjectData(
  deviaDir: string,
  workspaceRoot: string,
  fromRel: string,
  toRel: string,
  keys: ReadonlyArray<(abs: string) => string>,
): void {
  const from = path.resolve(workspaceRoot, fromRel);
  const to = path.resolve(workspaceRoot, toRel);
  for (const rel of ['', ...subfolders(to, MAX_DEPTH)]) {
    const oldAbs = path.join(from, rel);
    const newAbs = path.join(to, rel);
    const newProject = path.relative(workspaceRoot, newAbs).split(path.sep).join('/');
    for (const keyOf of keys) {
      const source = existingDir(deviaDir, keyOf(oldAbs), oldAbs);
      if (source === null) continue;
      merge(source, projectDataDir(deviaDir, keyOf(newAbs), newAbs), newProject);
    }
  }
}

/** The data folder `abs` owns today, or an unclaimed one from a released version. */
function existingDir(deviaDir: string, key: string, abs: string): string | null {
  const shared = path.join(deviaDir, 'projects', key);
  const own = `${shared}-${createHash('sha256').update(abs).digest('hex').slice(0, 8)}`;
  if (fs.existsSync(own)) return own;
  if (!fs.existsSync(shared)) return null;
  const owner = readOwner(shared);
  return owner === null || sameFolder(owner, abs) ? shared : null;
}

/** What is already at the destination is left over from an earlier project: it is kept aside. */
function merge(source: string, target: string, project: string): void {
  // A case-only rename on a case-insensitive disk: both names are one folder.
  if (fs.statSync(source).ino === fs.statSync(target).ino) {
    for (const entry of fs.readdirSync(target)) {
      if (/^session-.+\.json$/.test(entry)) setProject(path.join(target, entry), project);
    }
    return;
  }
  for (const entry of fs.readdirSync(source)) {
    if (entry === OWNER_FILE) continue;
    const destination = path.join(target, entry);
    if (fs.existsSync(destination)) fs.renameSync(destination, `${destination}.${Date.now()}.previous`);
    fs.renameSync(path.join(source, entry), destination);
    if (/^session-.+\.json$/.test(entry)) setProject(destination, project);
  }
  fs.rmSync(source, { recursive: true, force: true });
}

function setProject(file: string, project: string): void {
  try {
    const session = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(file, JSON.stringify({ ...session, project }, null, 2));
  } catch {
    // unreadable sessions are the session store's business: moved as they are
  }
}

function subfolders(root: string, depth: number, prefix = ''): string[] {
  if (depth === 0) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(path.join(root, prefix), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
    .flatMap((e) => {
      const rel = path.join(prefix, e.name);
      return [rel, ...subfolders(root, depth - 1, rel)];
    });
}

function readOwner(dir: string): string | null {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, OWNER_FILE), 'utf8')) as { path?: unknown };
    return typeof value.path === 'string' ? value.path : null;
  } catch {
    return null;
  }
}

function writeOwner(dir: string, abs: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, OWNER_FILE), JSON.stringify({ path: abs }));
}

/** Also true for two spellings of one folder on a case-insensitive disk. */
function sameFolder(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return fs.realpathSync.native(a) === fs.realpathSync.native(b);
  } catch {
    return false;
  }
}
