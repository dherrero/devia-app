# Code Graph (S-44)

Status: implemented
Verified: 97118103b334c9272c9a5eacbd8018722b46cdb3

## Purpose

Devia's own, fully local code graph of the user's project: served to every agent as the `devia-code-graph` MCP server and to the user as the `/graph` view. Indexing only ever starts from the user's button.

## Does

- Languages (`CODE_GRAPH_LANGUAGES`, `src/shared/domain/code-graph.ts`): TypeScript, JavaScript (`.ts .tsx .mts .cts .js .jsx .mjs .cjs`), Python, Java, Go, Dart. Node kinds `NODE_KINDS` (file, module, class, interface, enum, function, method, property, field, variable, constant, type_alias, namespace …); edge kinds `EDGE_KINDS` (`contains`, `calls`, `imports`, `exports`, `extends`, `implements`, `references`, `type_of`, `returns`, `instantiates`, `overrides`, `decorates`).
- Engine (`src/main/features/code-graph/engine/`, NO Electron imports because the main process, the index worker and the MCP process all load it): `discovery/` (file walk, `.gitignore`, > 1 MB / minified skipped), `extraction/` (tree-sitter wasm per language, `registry.ts`), `resolution/` (imports, path aliases, per-language resolvers, type inference), `indexer/` (`orchestrator.ts` `indexProject` + `EXTRACTION_VERSION`, worker thread, `sync.ts` incremental), `graph/` (callers/callees/impact/path, explore, affected, communities and hubs), `search/` (FTS5 on `name`, docstring/signature lower tier, substring fallback), `db/` (`schema.sql`, `openGraphDb` WAL + `busy_timeout` 5000, migrations, `queries.ts`, `writer-lock.ts`).
- Data: `<deviaDir>/code-graph/<projectKey(abs)>/graph.db` plus `project.json` (`ProjectDoc`: `createdAt`, `autoUpdate` default true, `agentAccess` (absent = on, only `false` stored), `builtAtCommit`, `indexedAt`). Nothing is written into the user's repo. A full index builds `graph.db.building` and renames it over `graph.db` only when finished. Every reader opens a READONLY handle per request and closes it before returning (Windows would block the swap).
- Single writer: `writer.lock` (`acquireWriterLock(dir, 'indexer' | 'sync')`), stolen when its pid is dead or both `since` and mtime are older than 30 min; a full index refreshes the mtime every 60 s. During a full index the MCP never syncs.
- TypeScript calls through injected dependency objects resolve (CG-M1): a constructor parameter property typed with an inline object (`private readonly deps: { sessions: SessionStore }`, nested up to 3 levels) or a local `type Deps = {…}` stores path facts `ft:deps.sessions` on the class (the alias stores `ft:sessions`), and `type-inference.ts` walks them with a pending path (`TypeRef.anon`). A member whose type is not a single known type (a union of two types) gives no edge. Methods of a class with `extends`/`implements` also emit `overrides`, so `graph_callers` of an implementation lists callers of the interface method "via dispatch".
- Typed object literals (CG-M2): `const s: T = {…}`, `{…} as T` / `as unknown as T`, `satisfies T` and `return {…}` in a function returning `T` make a `property` node per key (nested up to 3 levels, metadata `literalOf`/`literalPath`) and the resolver links each to the same-path member of `T` with an `implements` edge (provenance `heuristic`). Untyped literals, union types, `as never` stubs and plain `.cjs` objects without a declared type produce nothing; a module-level variable's methods keep being `o.m` members.
- Symbol-level imports (CG-M5): a named import (also through any chain of re-exports, depth ≤ 5) and a named re-export (`export { X } from`) add a `references` edge from the importing FILE node to the declared symbol, next to the file→file `imports` edge (which the view and sync keep using). `getImpact` reaches importers of a symbol through those edges; file-level imports only add importers that do not name any symbol of the file (`import * as ns`, side effects), and a barrel (file with named re-exports) reached as a dependent no longer drags in all its importers. `export * from` barrels still do.
- Same-name matches (CG-M8): when a symbol name has several matches, `graph_impact`/`graph_callers`/`graph_callees`/`graph_node` print `` `X` — N matches: use `path#X` to pick one `` with one line per match; a match that is a re-export (`reexportTarget` in `symbol-lookup.ts`) is tagged `[re-export of path#name]` and its section starts with a note saying its dependents import through that file and that the declaration's own dependents come from running the tool on `path#name`.
- `graph_affected` takes `depth` (1-4, default 2; 1 = direct importers/tests only) and prints `- path (hop N)` sorted by hop (`AffectedResult.hops`: changed file 0, naming-convention sibling test 1); `graph_impact` splits `Files to touch (direct, depth 1)` from `Files reached transitively (depth ≥ 2)`. `graph_affected` also ends with `By hop: 1: n files, 2: m files` and, when the depth cut hides dependents (a probe one hop deeper finds new files), a `Depth limit: N more files reached at hop D+1; re-run with depth D+1` line (S-100, from the S-99 G5 miss). Angular `.html` templates appear as dependents of their component.
- `graph_text` (CG-M3a, `engine/graph/text-search.ts`): bounded text search over project files (`.ts .js .py .java .go .dart .html .scss .css .json .md .yml`) for what the graph does not index: string literals, IPC channel names, templates. Literal by default, `regex`, `ignoreCase`, `glob`, `context` 0-2, `includeTests` (off), `limit` ≤ 200. Pure Node (no grep/rg process); reuses discovery (`.gitignore`, symlinks outside the root skipped, > 1 MB / minified skipped), `isPathContained` per file, NUL files skipped, lines cut at 2000 chars before matching, a 3 s deadline per call (`timedOut`) and a 10 s per-root file-list cache.
- `graph_exports { file }` (CG-M6, `engine/graph/exports.ts`): the exported top-level declarations of a file plus its re-exports (`export { X } from`, `export * from` as `*`), ordered by line with signatures. A cut `graph_explore` answer ends with a hint to use it, via `capOutput(text, max, hint)`. `includeInternal: true` (S-100, S-99 C8-5) also lists the module-private top-level declarations, marked `[internal]`; without it the answer says it lists exported symbols only.
- `graph_files { sort: 'importers', limit?, path? }` (S-100, S-99 G6): ranks production files by distinct production importers (`GraphQueries.importerCounts`; tests and self-imports excluded; default 20, max 200). A barrel and the files it re-exports can both count the same importer, so a port file can outrank the module that really holds the logic: read the number as "how many files import this path".
- Angular templates (CG-M4a): `*.component.html` files are indexed as language `html`, read as text (no HTML grammar, no wasm; `LanguageExtractor.extractText`). `@Component`/`@Directive` string `selector` and `templateUrl` land in the class metadata; the class gets a `references` edge to its template, and a template gets a `references` edge to each class whose selector matches a custom-element tag or attribute it uses (one candidate only; `SymbolIndex.bySelector`). Template expressions (CG-M4b: `{{ }}`, `[p]=`, `(e)=`, `*ngIf/*ngFor`, `@if/@for/@switch/@let`, scanned by hand in `angular-expressions.ts` because `@angular/compiler` is a devDependency) add `references` edges html → component member and, through declared types, → the field of the type (`checkpoint().thresholdPercent` → `CheckpointSettings.thresholdPercent`). `signal<T>()`, `model<T>()`, `input<T>()` and `input.required<T>()` with an explicit type argument give the property a call-return type `T`. Limits: locals (`let`, `@for` variable, `@let`, `#ref`) are file-wide, not block-scoped; pipes, inline `template:` strings and `ngTemplateOutlet` are not read; other `.html` files are not indexed.
- Catching up (T-888): `keepWatching` (boot, and every run start through `codeGraphMcpServer`) checks HEAD against `builtAtCommit` immediately, not after the 20 s poll. Behind by up to `FULL_REINDEX_FILES` (200) changed files it syncs; further behind it re-indexes in the background (measured on this repo, 420 changed files over 150 commits: sync 85 s vs full index 12 s); the old graph keeps answering meanwhile and the MCP still syncs file changes before every answer.
- Sync (`syncProject`) re-extracts added/modified/deleted files plus dependents and must equal a full reindex (`sync-parity.test.ts`); returns `fullIndexRequired` when `EXTRACTION_VERSION`, the root or a resolution config (`tsconfig*`/`jsconfig*`, `go.mod`, `pubspec.yaml`) changed. Watcher (`fs.watch` recursive, per-directory fallback capped at 2000 dirs ⇒ `watchDegraded`) runs only for the project open in `/graph` (max 5 watched); HEAD polled every 20 s for `staleReason: 'commit'`.
- MCP server `devia-code-graph` (`mcp-server/server.ts`, stdio, no SDK; args `--devia-dir <deviaDir> --project <abs>`): tools `graph_explore` (primary: a bag of exact symbol names → their source plus the call path), `graph_search`, `graph_node`, `graph_callers`, `graph_callees`, `graph_impact`, `graph_affected`, `graph_text`, `graph_exports`, `graph_files`, `graph_status`. Symbols accept `name`, `Class.method` or `file.ts#name`. Output capped at `MAX_OUTPUT_CHARS` 24 000 except `graph_explore` (file-count budget); a sync before answering with a 2 s soft deadline and a hard 5 s ceiling (`SYNC_CEILING_MS`).
- Gating: `codeGraphMcpServer(projectAbs)` returns a config only when that checkout has `graph.db` AND `agentAccess !== false`, decided at run start; the prompt block (`codeGraphProtocol`, ~47 words) is gated on that run's delivery.
- Worktrees: graphs are per checkout; an isolated pane's worktree gets its own graph seeded from the base with `VACUUM INTO` in a short-lived worker, then synced in the background; dropped when the worktree is removed. A worktree without a graph gets no server (never the base's).
- Usage metric (S-48): each `tools/call` is appended to `<dataDir>/tool-usage.jsonl`; the toolbar chip shows totals and warns when the graph is on but unused.
- Renderer `/graph` view (`src/renderer/app/features/code-graph/`): Cytoscape.js + `cytoscape-fcose` (lazy chunk, behind the `GraphRenderer` port), `CodeGraphStateService`, `GraphViewStore` (expansions, LRU cap, filters), components empty-state, index-progress, toolbar, canvas, search, filters, node-detail; `resolveCollisions` keeps nodes from overlapping.
- Incremental sync runs in a worker thread (`engine/indexer/sync-runner.ts`), like the full index, so a large branch switch does not freeze the app.

## Does NOT

- Does NOT index automatically: the user starts it; with `autoUpdate` it only syncs an already indexed project.
- Does NOT support languages beyond the six above (add one per the checklist below).
- Receiver typing follows initializer/declared types only; an untyped receiver, ambiguous name or more than one candidate gives NO edge (silence beats a wrong edge). Known gaps: Python `global` reassignment, TS class declared in a function hiding an imported one, generic arrow type parameters, Python `match/case` captures, Dart `show`/`hide`, ambient `.d.ts` globals, computed receivers `a().b()`.
- JS/CJS audit (CG-M10, rev 9854e20): 26 indexed `.js/.cjs/.mjs` files; 4 use relative `require`/`import` (6 occurrences, 5 linked, the sixth is a second require of an already linked file), 4 use `module.exports` and all 4 have nodes. No gap reaches the 5-file threshold, so nothing was implemented. Known miss: an untyped CommonJS object literal (`tools/agent-e2e/headless.cjs` `createSessionStore()`) is not linked to the TS port it fakes (no declared type; a JSDoc `@type`/`@returns` would be the way if it ever matters).
- Does NOT replace reading code or grep: `graph_*` answers structure, flow and impact only.
- When to use which:
  - Graph: tests to run after a change (`graph_affected`), importers/dependents (`graph_impact`), call chains (`graph_callers`/`graph_callees`), a bag of symbols' source (`graph_explore`).
  - grep: string literals and IPC channel names, HTML templates and JSON: use `graph_text`; a missing caller can be a graph gap, not proof of none.
- Scale target is ~50k nodes per DB; the view caps children per expansion (500), visible elements (`VISIBLE_ELEMENT_CAP` 8000) and edges per page (5000).
- The oracle test (`tools/code-graph/oracle.test.ts`) is skipped without `CODEGRAPH_ORACLE_BIN`.

## Entry points

- `src/main/features/code-graph/index.ts:buildCodeGraphFeature` — wiring
- `src/main/features/code-graph/application/code-graph.use-case.ts` — status/index/cancel/reset/update/watch
- `src/main/features/code-graph/application/graph-view.use-case.ts` — view queries
- `src/main/features/code-graph/engine/indexer/orchestrator.ts:indexProject`
- `src/main/features/code-graph/engine/indexer/sync.ts` — incremental sync
- `src/main/features/code-graph/engine/db/schema.sql` — schema
- `src/main/features/code-graph/mcp-server/server.ts` — MCP process
- `src/main/features/code-graph/mcp-server/graph-tools.ts` — tools
- `src/main/features/code-graph/mcp-server/code-graph-mcp-injector.ts` — gating
- `src/main/features/code-graph/ipc/code-graph.ipc.ts`
- `src/renderer/app/features/code-graph/code-graph-page.component.ts` — `/graph` route
- `src/shared/domain/code-graph.ts` — shared types

## IPC / MCP surface

- MCP tools above; IPC `code-graph:status`, `code-graph:index`, `code-graph:cancel`, `code-graph:reset`, `code-graph:set-agent-access`, `code-graph:set-auto-update`, `code-graph:update`, `code-graph:watch`, `code-graph:unwatch`, `code-graph:overview`, `code-graph:expand`, `code-graph:node-detail`, `code-graph:search`, `code-graph:usage`, push events `code-graph:progress` and `code-graph:status-changed`.

## Persistence

`<deviaDir>/code-graph/<projectKey>/graph.db`, `project.json`, `writer.lock`, `tool-usage.jsonl`.

## Config

Per-project toggles `autoUpdate` and `agentAccess` live in `project.json`, not in `DeviaConfig`.

## Gotchas

- `ELECTRON_RUN_AS_NODE` + wasm: `node:sqlite` (FTS5 + WAL) and `web-tree-sitter` work under Electron-as-Node straight from `app.asar` (no `asarUnpack`); `tsc` copies no assets, so `scripts/copy-assets.cjs` copies `wasm/*.wasm` and `db/*.sql` to `dist` (`watch:main`/`dev` skip it, hence the `resolveWasmDir` fallback to `src`). Never `import.meta` in `src/main` (CommonJS). Each tree-sitter `Tree` must be `delete()`d.
- Bump `EXTRACTION_VERSION` whenever an extractor changes what it stores, so old graphs re-index instead of drifting.
- The server id `devia-code-graph` is copied into the runner, `agents/shared/native-config-mcp.ts` and the Gemini def (features never import each other); `src/main/features/code-graph-server-id.test.ts` pins every copy.
- Parts of the engine are adapted from codegraph (MIT); see `NOTICE` (each adapted file starts with an attribution line, kept in sync by `tools/notice-code-graph.test.ts`).
- Perf budgets: full index ≤ 90 s, 1-file sync ≤ 500 ms, `graph_explore` ≤ 1 s, overview ≤ 300 ms, expand ≤ 200 ms, worker RSS ≤ 1.5 GB (`bestOf` + `perfBudget` in `engine/graph/test-graph.ts`).
- Adding a language: vendor the wasm and list it in `NOTICE`; map extensions in `grammars.ts` and add it to `CODE_GRAPH_LANGUAGES`; write `engine/extraction/languages/<lang>.ts` (+ `<lang>-types.ts`); one `registerExtractor` line in `registry.ts`; a `LanguageResolver` in `engine/resolution/languages/`; test conventions in `discovery/test-detection.ts`; fixtures, `receiver-types.test.ts`/`sync-parity.test.ts` rows, an oracle fixture, bump `EXTRACTION_VERSION`.

## Engine evaluation

`npm run eval:graph` (about 15 s) runs the S-98 battery A/B as deterministic, offline engine calls (no MCP, no LLM) and scores F1 per case against the frozen ground truth in `tools/code-graph/eval/cases.ts`. It extracts the rev in `baseline.json` with `git archive` into `os.tmpdir()/devia-graph-eval-<rev>`, indexes it and prints `qid | f1 | tp/fp/fn | status` (also in `last-run.json`, git-ignored).

- A case without `knownFailing` must not drop below its `baseline.json` F1.
- A case with `knownFailing: 'CG-Mn'` MUST keep failing; when it passes the eval fails and asks you to remove the marker and raise the baseline. Cases whose tool does not exist yet are `skip: true`.
- Add a case: append to `EVAL_CASES` (expected = files, or base symbol names with `scoreBy: 'symbol'`), then `CODE_GRAPH_EVAL_UPDATE=1 npm run eval:graph` to rewrite the baseline and commit it.
- Another rev: `CODE_GRAPH_EVAL_REV=<sha>`.

## Tests

`src/main/features/code-graph/**/*.test.ts` (incl. `sync-parity.test.ts`), `tools/code-graph/` (oracle, bench), `tools/i18n-code-graph-orphans.test.ts`, renderer specs.

## Related

[agent-instructions](agent-instructions.md): the `/graph` page also shows its oversized `AGENTS.md` banner.

[mcp.md](mcp.md), [split-view.md](split-view.md), [../reference/mcp-servers.md](../reference/mcp-servers.md)
