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
/** How far into the workspace a project with a colliding name is looked for. */
const COLLIDER_DEPTH = 3;

/** Files the kanban and memory stores name with their own folding of the path. */
const BOARD_FILE = /^(kanban|memory|bootstrap)\.json/;
const SESSION_FILE = /^session-.+\.json$/;

interface Owner {
  path: string;
  /** The folder predates owners, so it may hold the data of several projects. */
  legacy: boolean;
}

export function projectDataDir(deviaDir: string, key: string, projectPath: string): string {
  const abs = path.resolve(projectPath);
  const shared = path.join(deviaDir, 'projects', key);
  const own = ownDir(shared, abs);
  if (fs.existsSync(own)) return own;
  const owner = readOwner(shared);
  if (owner !== null && !sameFolder(owner.path, abs) && fs.existsSync(owner.path)) {
    split(shared, own, abs, owner.legacy);
    return own;
  }
  const legacy = owner?.legacy ?? hasData(shared);
  fs.mkdirSync(shared, { recursive: true });
  if (owner === null || !sameFolder(owner.path, abs)) writeOwner(shared, { path: abs, legacy });
  return shared;
}

/**
 * Carries the data of `fromRel`, and of every folder under it, to `toRel`.
 * Call it after the folder itself has been renamed. `keys` are the schemes
 * folders are named with: the one for sessions first, then those for the board and memory.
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
  const others = subfolders(path.resolve(workspaceRoot), COLLIDER_DEPTH).map((rel) => path.resolve(workspaceRoot, rel));
  for (const rel of ['', ...subfolders(to, MAX_DEPTH)]) {
    const oldAbs = path.join(from, rel);
    const newAbs = path.join(to, rel);
    const newProject = path.relative(workspaceRoot, newAbs).split(path.sep).join('/');
    for (const [index, keyOf] of keys.entries()) {
      const source = existingDir(deviaDir, keyOf(oldAbs), oldAbs);
      if (source === null) continue;
      const shared = (readOwner(source)?.legacy ?? true)
        && others.some((abs) => abs !== newAbs && keys.some((k) => k(abs) === keyOf(oldAbs)));
      const target = projectDataDir(deviaDir, keyOf(newAbs), newAbs);
      // With several schemes the first one names sessions and the rest the board: each
      // moves only its own files, since their folders coincide for some names and not others.
      const wanted = (file: string): boolean => keys.length === 1 || BOARD_FILE.test(file) === index > 0;
      merge(source, target, { oldAbs, newProject, shared, wanted });
    }
  }
}

/** The data folder `abs` owns today, or an unclaimed one from a released version. */
function existingDir(deviaDir: string, key: string, abs: string): string | null {
  const shared = path.join(deviaDir, 'projects', key);
  const own = ownDir(shared, abs);
  if (fs.existsSync(own)) return own;
  if (!fs.existsSync(shared)) return null;
  const owner = readOwner(shared);
  return owner === null || sameFolder(owner.path, abs) ? shared : null;
}

interface Move {
  oldAbs: string;
  newProject: string;
  /** Another project still uses the source: its sessions stay and the rest is copied. */
  shared: boolean;
  wanted: (file: string) => boolean;
}

/** What is already at the destination is left over from an earlier project: it is kept aside. */
function merge(source: string, target: string, move: Move): void {
  // A case-only rename on a case-insensitive disk, or a scheme that names both alike.
  if (fs.statSync(source).ino === fs.statSync(target).ino) {
    for (const entry of fs.readdirSync(target)) {
      const file = path.join(target, entry);
      if (SESSION_FILE.test(entry) && belongs(move.oldAbs, file)) setProject(file, move.newProject);
    }
    return;
  }
  for (const entry of fs.readdirSync(source)) {
    if (entry === OWNER_FILE || !move.wanted(entry)) continue;
    const from = path.join(source, entry);
    const session = SESSION_FILE.test(entry);
    if (move.shared && session && !belongs(move.oldAbs, from)) continue;
    const destination = path.join(target, entry);
    if (fs.existsSync(destination)) fs.renameSync(destination, `${destination}.${Date.now()}.previous`);
    if (move.shared && !session) fs.cpSync(from, destination, { recursive: true });
    else fs.renameSync(from, destination);
    if (session) setProject(destination, move.newProject);
  }
  if (!hasData(source)) fs.rmSync(source, { recursive: true, force: true });
}

/** Gives a colliding project its folder. From a legacy one it takes its sessions and a copy of the rest. */
function split(shared: string, own: string, abs: string, legacy: boolean): void {
  fs.mkdirSync(own, { recursive: true });
  for (const entry of legacy ? fs.readdirSync(shared) : []) {
    if (entry === OWNER_FILE) continue;
    const from = path.join(shared, entry);
    if (!SESSION_FILE.test(entry)) fs.cpSync(from, path.join(own, entry), { recursive: true });
    else if (belongs(abs, from)) fs.renameSync(from, path.join(own, entry));
  }
  writeOwner(own, { path: abs, legacy: false });
}

/** Whether a session file names the project at `abs` (it records the workspace-relative path). */
function belongs(abs: string, sessionFile: string): boolean {
  try {
    const { project } = JSON.parse(fs.readFileSync(sessionFile, 'utf8')) as { project?: unknown };
    return typeof project === 'string' && abs.split(path.sep).join('/').endsWith(`/${project}`);
  } catch {
    return false;
  }
}

function ownDir(shared: string, abs: string): string {
  return `${shared}-${createHash('sha256').update(abs).digest('hex').slice(0, 8)}`;
}

function hasData(dir: string): boolean {
  try {
    return fs.readdirSync(dir).some((entry) => entry !== OWNER_FILE);
  } catch {
    return false;
  }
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

function readOwner(dir: string): Owner | null {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, OWNER_FILE), 'utf8')) as Partial<Owner>;
    return typeof value.path === 'string' ? { path: value.path, legacy: value.legacy === true } : null;
  } catch {
    return null;
  }
}

function writeOwner(dir: string, owner: Owner): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, OWNER_FILE), JSON.stringify(owner));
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
