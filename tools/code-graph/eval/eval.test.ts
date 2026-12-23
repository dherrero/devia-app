import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openGraphDb } from '../../../src/main/features/code-graph/engine/db/connection';
import { GraphQueries } from '../../../src/main/features/code-graph/engine/db/queries';
import { GRAPH_DB_FILE, indexProject } from '../../../src/main/features/code-graph/engine/indexer/orchestrator';
import baseline from './baseline.json';
import { EVAL_CASES } from './cases';
import { runCase } from './run-case';
import { score } from './score';

// Deterministic, offline regression benchmark of the engine (S-44 T-908).
//   npm run eval:graph                 compare against baseline.json
//   CODE_GRAPH_EVAL_UPDATE=1 npm run eval:graph   rewrite baseline.json from this run
// The rev under test is extracted with `git archive` (read-only, no worktree).

const ENABLED = process.env['CODE_GRAPH_EVAL'] === '1';
const UPDATE = process.env['CODE_GRAPH_EVAL_UPDATE'] === '1';
const REV = process.env['CODE_GRAPH_EVAL_REV'] ?? baseline.rev;
const REPO = path.resolve(__dirname, '../../..');
const EPS = 0.001;

async function indexedRev(): Promise<{ dataDir: string; src: string }> {
  const base = path.join(os.tmpdir(), `devia-graph-eval-${REV}`);
  const src = path.join(base, 'src');
  const dataDir = path.join(base, 'data');
  if (!fs.existsSync(path.join(dataDir, GRAPH_DB_FILE))) {
    fs.rmSync(base, { recursive: true, force: true });
    fs.mkdirSync(src, { recursive: true });
    const tar = execFileSync('git', ['archive', REV], { cwd: REPO, maxBuffer: 1 << 30 });
    execFileSync('tar', ['-x', '-C', src], { input: tar });
    await indexProject({ root: src, dataDir });
  }
  return { dataDir, src };
}

describe.skipIf(!ENABLED)('code graph engine regression eval', () => {
  it('scores the S-98 battery against the baseline', { timeout: 600_000 }, async () => {
    const { dataDir, src } = await indexedRev();
    const db = openGraphDb(path.join(dataDir, GRAPH_DB_FILE), { readonly: true });
    const q = new GraphQueries(db);
    const rows: { qid: string; f1: number; tp: number; fp: number; fn: number; status: string }[] = [];
    const failures: string[] = [];
    try {
      for (const c of EVAL_CASES) {
        if (c.skip) {
          rows.push({ qid: c.qid, f1: 0, tp: 0, fp: 0, fn: c.expected.length, status: `skipped (${c.knownFailing ?? 'no tool'})` });
          continue;
        }
        const s = score(c.expected, await runCase(q, c, src));
        const prev = (baseline.cases as Record<string, number>)[c.qid];
        let status = 'ok';
        if (c.knownFailing !== undefined) {
          status = `known-failing ${c.knownFailing}`;
          if (s.f1 >= 1 - EPS && !UPDATE) failures.push(`${c.qid} ya pasa: quita knownFailing: '${c.knownFailing}' y sube la línea base`);
        } else if (prev !== undefined && s.f1 < prev - EPS && !UPDATE) {
          status = 'REGRESSION';
          failures.push(`${c.qid}: f1 ${s.f1.toFixed(3)} < baseline ${prev.toFixed(3)}`);
        }
        rows.push({ qid: c.qid, f1: s.f1, tp: s.tp, fp: s.fp, fn: s.fn, status });
      }
    } finally {
      db.close();
    }
    const table = rows.map((r) => `${r.qid.padEnd(6)} ${r.f1.toFixed(2)}  ${r.tp}/${r.fp}/${r.fn}  ${r.status}`).join('\n');
    console.log(`rev ${REV}\nqid    f1    tp/fp/fn  status\n${table}`);
    fs.writeFileSync(path.join(__dirname, 'last-run.json'), JSON.stringify({ rev: REV, rows }, null, 2));
    if (UPDATE) {
      const cases: Record<string, number> = {};
      for (const r of rows) if (!r.status.startsWith('skipped')) cases[r.qid] = Math.round(r.f1 * 1000) / 1000;
      fs.writeFileSync(path.join(__dirname, 'baseline.json'), JSON.stringify({ rev: REV, cases }, null, 2) + '\n');
    }
    expect(failures).toEqual([]);
  });

  it('every expected file of a file-scored case exists at the rev under test', () => {
    const files = new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', REV], { cwd: REPO, maxBuffer: 1 << 28 }).toString().split('\n'));
    const missing = EVAL_CASES.filter((c) => c.scoreBy === 'file').flatMap((c) => c.expected.filter((f) => !files.has(f)).map((f) => `${c.qid}: ${f}`));
    expect(missing).toEqual([]);
  });
});
