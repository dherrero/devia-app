import { GraphQueries } from '../../../src/main/features/code-graph/engine/db/queries';
import { getExports } from '../../../src/main/features/code-graph/engine/graph/exports';
import { getAffected } from '../../../src/main/features/code-graph/engine/graph/affected';
import { lookupSymbol } from '../../../src/main/features/code-graph/engine/graph/symbol-lookup';
import { getCallees, getCallers, getImpact } from '../../../src/main/features/code-graph/engine/graph/traversal';
import { searchText } from '../../../src/main/features/code-graph/engine/graph/text-search';
import { searchSymbols } from '../../../src/main/features/code-graph/engine/search/search';
import type { NodeKind } from '../../../src/shared/domain/code-graph';
import type { EvalCase } from './cases';

const isTestPath = (p: string): boolean => /\.(test|spec)\.[cm]?[jt]sx?$/.test(p);
const uniq = (xs: string[]): string[] => [...new Set(xs)];

/** Runs one case against the engine (no MCP, no LLM) and returns what it answered. */
export async function runCase(q: GraphQueries, c: EvalCase, projectRoot: string): Promise<string[]> {
  const a = c.args;
  const str = (k: string): string => String(a[k] ?? '');
  const excludeTests = a['excludeTests'] === true;
  const only = typeof a['pathMatches'] === 'string' ? new RegExp(a['pathMatches']) : undefined;
  const keepFile = (f: string): boolean => !(excludeTests && isTestPath(f)) && !(a['testsOnly'] === true && !isTestPath(f)) && (only ? only.test(f) : true);
  // A re-export (`export` node) is not the declaration: impact/callers start from the real symbol.
  const root = (): { id: string; filePath: string } | undefined => lookupSymbol(q, str('symbol')).find((n) => n.kind !== 'export' && n.kind !== 'import');

  switch (c.tool) {
    case 'search': {
      const kinds = a['kinds'] as NodeKind[] | undefined;
      const re = typeof a['nameMatches'] === 'string' ? new RegExp(a['nameMatches'], 'i') : undefined;
      const prefix = typeof a['pathPrefix'] === 'string' ? a['pathPrefix'] : undefined;
      const hits = searchSymbols(q, str('query'), { ...(kinds && { kinds }), limit: Number(a['limit'] ?? 50), includeTests: !excludeTests })
        .map((h) => h.node)
        .filter((n) => (re ? re.test(n.name) : n.name === str('query')))
        .filter((n) => (a['exportedOnly'] === true ? n.isExported : true))
        .filter((n) => (prefix ? n.filePath.startsWith(prefix) : true))
        .filter((n) => keepFile(n.filePath));
      return uniq(hits.map((n) => (c.scoreBy === 'symbol' ? n.name : n.filePath)));
    }
    case 'callers':
    case 'callees': {
      const r = root();
      if (!r) return [];
      const fn = c.tool === 'callers' ? getCallers : getCallees;
      const hits = fn(q, r.id, { depth: Number(a['depth'] ?? 1), limit: 500, includeInheritance: true });
      if (c.scoreBy === 'symbol') return uniq(hits.map((h) => h.node.name));
      return uniq(hits.map((h) => h.node.filePath).filter((f) => f !== r.filePath && keepFile(f) && (a['includeTests'] === true || !isTestPath(f))));
    }
    case 'impact': {
      const r = root();
      if (!r) return [];
      const res = getImpact(q, r.id, { depth: Number(a['depth'] ?? 1), limit: 500 });
      return uniq((res?.files ?? []).filter(keepFile));
    }
    case 'affected':
      return uniq(getAffected(q, a['files'] as string[], { depth: Number(a['depth'] ?? 2), limit: 500 }).tests);
    case 'files': {
      const prefix = str('path').replace(/\/?$/, '/');
      return q.filePaths().filter((f) => f.startsWith(prefix) && keepFile(f));
    }
    case 'text': {
      const r = await searchText(projectRoot, str('query'), { glob: typeof a['glob'] === 'string' ? a['glob'] : 'src/**', regex: a['regex'] === true, limit: 200 }, q.testFilePaths());
      return uniq(r.hits.map((h) => h.file).filter(keepFile));
    }
    case 'exports':
      return uniq((getExports(q, str('file')) ?? []).map((e) => e.name));
    case 'importers':
      return uniq(q.importingFilePaths(str('file')).filter(keepFile));
    default:
      throw new Error(`eval tool "${c.tool}" is not implemented yet (case ${c.qid} must be skip:true)`);
  }
}
