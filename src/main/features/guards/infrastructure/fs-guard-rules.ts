import * as fs from 'node:fs';
import * as path from 'node:path';

import { parseGuardFile } from '../../../../shared/domain/guard-file';
import type { GuardRule } from '../../../../shared/domain/guards';

const MAX_FILES = 20;
const MAX_BYTES = 8 * 1024;

export interface LoadedGuards {
  rules: GuardRule[];
  /** One line per problem, naming the file and the reason, never its content. */
  diagnostics: string[];
}

function realDirectory(p: string): boolean {
  try {
    const st = fs.lstatSync(p);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Reads the project's own rules from `<projectDir>/.devia/guards/*.md` (S-71).
 * The folder is written by the project, and so possibly by the agent: symlinks
 * are refused (the folder, its parent and the files), sizes and counts are
 * capped, and nothing here ever throws or runs the content.
 */
export function loadProjectGuards(projectDir: string): LoadedGuards {
  const out: LoadedGuards = { rules: [], diagnostics: [] };
  const devia = path.join(projectDir, '.devia');
  const dir = path.join(devia, 'guards');
  if (!realDirectory(devia) || !realDirectory(dir)) return out;

  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.md') && !n.startsWith('.')).sort();
  } catch {
    return out;
  }

  let considered = 0;
  const seen = new Set<string>();
  for (const name of names) {
    const file = path.join(dir, name);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(file);
    } catch {
      continue;
    }
    if (st.isDirectory()) continue;
    if (considered >= MAX_FILES) {
      out.diagnostics.push(`${name}: ignored, at most ${MAX_FILES} rule files are read`);
      continue;
    }
    considered += 1;
    if (st.isSymbolicLink() || !st.isFile()) {
      out.diagnostics.push(`${name}: ignored, it is not a regular file`);
      continue;
    }
    if (st.size > MAX_BYTES) {
      out.diagnostics.push(`${name}: ignored, it is larger than ${MAX_BYTES / 1024} KiB`);
      continue;
    }
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      out.diagnostics.push(`${name}: ignored, it could not be read`);
      continue;
    }
    const parsed = parseGuardFile(text, name);
    if (!parsed.rule) {
      out.diagnostics.push(`${name}: ${parsed.error ?? 'invalid'}`);
      continue;
    }
    if (seen.has(parsed.rule.id)) {
      out.diagnostics.push(`${name}: ignored, the id "${parsed.rule.id}" is already defined by an earlier file`);
      continue;
    }
    seen.add(parsed.rule.id);
    out.rules.push(parsed.rule);
  }
  return out;
}
