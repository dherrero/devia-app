import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { SkillFileInput } from '../../../../shared/domain/install-audit';

const MAX_FILES = 200;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_ENTRIES_VISITED = 3000;
const MAX_DEPTH = 8;
const NO_FOLLOW = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;

function inside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

function digestOf(bytes: Buffer): string {
  return crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 8);
}

function readFileBounded(abs: string): { text?: string; binary?: boolean; oversize?: boolean; executable?: boolean; digest?: string } | null {
  let fd: number | undefined;
  try {
    // O_NOFOLLOW: a file swapped for a symlink after the lstat is refused, not followed.
    fd = fs.openSync(abs, fs.constants.O_RDONLY | NO_FOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    const executable = process.platform !== 'win32' && (st.mode & 0o111) !== 0;
    // An oversize file is not read at all; its size stands in for its content in the digest.
    if (st.size > MAX_FILE_BYTES) return { oversize: true, executable, digest: `size${st.size.toString(16)}`.slice(0, 8) };
    const buf = Buffer.alloc(Math.min(st.size, MAX_FILE_BYTES));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const bytes = buf.subarray(0, n);
    const digest = digestOf(bytes);
    if (bytes.subarray(0, 8192).includes(0)) return { binary: true, executable, digest };
    return { text: bytes.toString('utf8'), executable, digest };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* nothing to do */ }
    }
  }
}

/**
 * Reads a skill folder for the install audit (S-72). Bounded in files, size and
 * work; a symlink is never followed (one leaving the folder is only reported);
 * nothing here throws. The content stays inside the returned objects and is
 * never logged.
 */
export function readSkillFiles(skillDir: string): SkillFileInput[] {
  const out: SkillFileInput[] = [];
  let visited = 0;
  let real: string;
  try {
    real = fs.realpathSync(skillDir);
  } catch {
    return out;
  }
  let truncated = false;

  const visit = (dir: string, rel: string, depth: number): void => {
    if (truncated) return;
    if (depth > MAX_DEPTH) { truncated = true; return; }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (truncated) return;
      if (++visited > MAX_ENTRIES_VISITED) { truncated = true; return; }
      if (entry.name === '.git') continue;
      const abs = path.join(dir, entry.name);
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
      let st: fs.Stats;
      try {
        st = fs.lstatSync(abs);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) {
        let target: string | undefined;
        try { target = fs.realpathSync(abs); } catch { target = undefined; }
        if (target === undefined || !inside(real, target)) {
          if (out.length >= MAX_FILES) { truncated = true; return; }
          out.push({ path: relPath, isSymlinkOutside: true });
        }
        continue;
      }
      if (st.isDirectory()) {
        visit(abs, relPath, depth + 1);
        continue;
      }
      if (!st.isFile()) continue;
      if (out.length >= MAX_FILES) { truncated = true; return; }
      const read = readFileBounded(abs);
      out.push({ path: relPath, ...(read ?? {}) });
    }
  };

  visit(real, '', 0);
  if (truncated) out.push({ path: '[the audit did not read the whole folder]', incomplete: true });
  return out;
}
