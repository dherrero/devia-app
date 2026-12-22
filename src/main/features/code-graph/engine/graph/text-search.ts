import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isPathContained } from '../../../../shared/workspace-paths';
import { discoverFiles, type DiscoveredFile } from '../discovery/discover';
import { compileGlob } from '../../mcp-server/format';

// Bounded text search over the project's files (S-44 CG-M3a): string literals, IPC channel
// names, templates and JSON that the symbol graph does not index. Pure Node (no grep/rg
// process), inherits discovery's .gitignore / symlink / size / minified rules, and every file
// is checked to stay inside the root before it is read.

export const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.java', '.go', '.dart',
  '.html', '.scss', '.css', '.json', '.md', '.yml', '.yaml',
]);

export interface TextSearchOptions {
  glob?: string;
  regex?: boolean;
  ignoreCase?: boolean;
  context?: number;
  includeTests?: boolean;
  limit?: number;
  deadlineMs?: number;
  now?: () => number;
}

export interface TextHit {
  file: string;
  line: number;
  text: string;
  before?: string[];
  after?: string[];
}

export interface TextSearchResult {
  hits: TextHit[];
  total: number;
  filesScanned: number;
  truncated: boolean;
  timedOut: boolean;
  /** Set when `regex` was requested and the pattern does not compile. */
  invalidPattern?: string;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const DEFAULT_DEADLINE_MS = 3000;
const MAX_LINE_CHARS = 2000;
const SHOWN_LINE_CHARS = 200;
const BATCH = 16;
const LIST_TTL_MS = 10_000;
const TEST_NAME = /\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|tests?)\//;

interface CachedList {
  at: number;
  files: DiscoveredFile[];
}
const listCache = new Map<string, CachedList>();

const ext = (rel: string): string => {
  const dot = rel.lastIndexOf('.');
  return dot < 0 ? '' : rel.slice(dot).toLowerCase();
};

async function listFiles(root: string, now: () => number): Promise<DiscoveredFile[]> {
  const hit = listCache.get(root);
  if (hit && now() - hit.at < LIST_TTL_MS) return hit.files;
  const { files, configs } = await discoverFiles(root, {
    isSupported: (rel) => TEXT_EXTENSIONS.has(ext(rel)),
    isConfig: (rel) => TEXT_EXTENSIONS.has(ext(rel)),
  });
  const all = [...files, ...configs].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  listCache.set(root, { at: now(), files: all });
  return all;
}

function matcher(pattern: string, opts: TextSearchOptions): ((line: string) => boolean) | string {
  if (opts.regex === true) {
    try {
      const re = new RegExp(pattern, opts.ignoreCase === true ? 'i' : '');
      return (line) => re.test(line);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }
  if (opts.ignoreCase === true) {
    const needle = pattern.toLowerCase();
    return (line) => line.toLowerCase().includes(needle);
  }
  return (line) => line.includes(pattern);
}

export async function searchText(
  root: string,
  pattern: string,
  opts: TextSearchOptions = {},
  testFiles: ReadonlySet<string> = new Set(),
): Promise<TextSearchResult> {
  const now = opts.now ?? Date.now;
  const empty: TextSearchResult = { hits: [], total: 0, filesScanned: 0, truncated: false, timedOut: false };
  const test = matcher(pattern, opts);
  if (typeof test === 'string') return { ...empty, invalidPattern: test };
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(opts.limit ?? DEFAULT_LIMIT)));
  const context = Math.min(2, Math.max(0, Math.floor(opts.context ?? 0)));
  const globMatch = opts.glob ? compileGlob(opts.glob) : undefined;
  const byName = opts.glob !== undefined && !opts.glob.includes('/');
  const deadline = now() + (opts.deadlineMs ?? DEFAULT_DEADLINE_MS);
  const rootAbs = path.resolve(root);

  const all = await listFiles(root, now);
  const candidates = all.filter((f) => {
    if (opts.includeTests !== true && (TEST_NAME.test(f.relPath) || testFiles.has(f.relPath))) return false;
    if (!globMatch) return true;
    return globMatch(byName ? f.relPath.slice(f.relPath.lastIndexOf('/') + 1) : f.relPath);
  });

  const hits: TextHit[] = [];
  let total = 0;
  let scanned = 0;
  let timedOut = false;
  for (let i = 0; i < candidates.length; i += BATCH) {
    if (now() > deadline) {
      timedOut = true;
      break;
    }
    const batch = candidates.slice(i, i + BATCH);
    const contents = await Promise.all(
      batch.map(async (f) => {
        if (!isPathContained(path.resolve(rootAbs, f.relPath), rootAbs)) return undefined;
        try {
          const buf = await fs.readFile(f.absPath);
          if (buf.subarray(0, 4096).includes(0)) return undefined;
          return buf.toString('utf8');
        } catch {
          return undefined;
        }
      }),
    );
    batch.forEach((f, k) => {
      const text = contents[k];
      if (text === undefined) return;
      scanned++;
      const lines = text.split('\n');
      for (let n = 0; n < lines.length; n++) {
        const raw = lines[n] ?? '';
        if (!test(raw.length > MAX_LINE_CHARS ? raw.slice(0, MAX_LINE_CHARS) : raw)) continue;
        total++;
        if (hits.length >= limit) continue;
        const hit: TextHit = { file: f.relPath, line: n + 1, text: raw.trim().slice(0, SHOWN_LINE_CHARS) };
        if (context > 0) {
          hit.before = lines.slice(Math.max(0, n - context), n).map((l) => l.trim().slice(0, SHOWN_LINE_CHARS));
          hit.after = lines.slice(n + 1, n + 1 + context).map((l) => l.trim().slice(0, SHOWN_LINE_CHARS));
        }
        hits.push(hit);
      }
    });
  }
  return { hits, total, filesScanned: scanned, truncated: total > hits.length, timedOut };
}
