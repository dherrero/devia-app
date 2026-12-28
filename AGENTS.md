# Agents

Single source of truth for how to work in this repository. `CLAUDE.md` is only a
pointer back to this file.

## What this app is

Devia is an open-source (Apache-2.0) Electron desktop app that drives CLI coding agents (Claude Code, Codex, Gemini CLI, OpenCode, Pi and more) from a single window. The renderer is an Angular 21 SPA; the main process is Node.js TypeScript compiled to CommonJS. Everything runs locally.

This file is for AI consumption: keep it in English. Community files (`README*`, `CONTRIBUTING.md`, `SECURITY.md`) are English with the Spanish README as the original; UI strings live in `src/renderer/assets/i18n/*.json`. Reply to the maintainer in Spanish.

---

## Documentation index

Read the file that matches the task before changing anything.

| File | What it holds | Read it when |
| --- | --- | --- |
| [docs/README.md](docs/README.md) | Index of every page in `docs/`, one per feature | looking for a page not listed here |
| [docs/capabilities.md](docs/capabilities.md) | Capability matrix: does Devia do X? | checking or changing what Devia does |
| [docs/CONVENTIONS.md](docs/CONVENTIONS.md) | Writing rules for `docs/` | writing or editing any page |
| [docs/reference/feature-index.md](docs/reference/feature-index.md) | One row per feature in `src/main/features/` with its page | touching any feature |
| [docs/architecture/subsystems.md](docs/architecture/subsystems.md) | Split view, agent layers, ACP, UI tools, Devia Method, kanban, code graph, routines, code mode | touching any of those, the runner, mappers or worktrees |
| [docs/architecture/renderer.md](docs/architecture/renderer.md) | Renderer services and components, orphaned cards, chat windowing | touching `src/renderer/` |
| [docs/architecture/shared-domain.md](docs/architecture/shared-domain.md) | Key types in `src/shared/domain/` and contracts | adding or looking for a domain type |
| [docs/architecture/process-and-ipc.md](docs/architecture/process-and-ipc.md) | Process model, bridge, IPC conventions, spellcheck | touching main, preload, IPC or text fields |
| [docs/architecture/build-and-distribution.md](docs/architecture/build-and-distribution.md) | Packaging, native modules, signing, CI, release | touching the build, dependencies, packaging or release |
| [docs/architecture/security-guards.md](docs/architecture/security-guards.md) | Security guards with code locations | touching fs paths, IPC input, HTML rendering or file sending |
| [docs/architecture/agent-layers.md](docs/architecture/agent-layers.md) | render ↔ core ↔ mappers ↔ CLI | touching a mapper or adding an agent |
| [docs/architecture/persistence-layout.md](docs/architecture/persistence-layout.md) | Everything under `~/.devia-app/` | adding or changing persisted data |
| [docs/reference/ipc-channels.md](docs/reference/ipc-channels.md) | IPC channels by prefix | adding or looking for a channel |
| [docs/reference/i18n.md](docs/reference/i18n.md) | Languages and parity tooling | adding or changing user-visible strings |

---

## Repo layout

```
devia-app/
├── src/
│   ├── main/               Electron main process (TS → dist/main/main/, CommonJS)
│   │   ├── shell/          Entry points: main.ts, preload.ts, composition-root.ts
│   │   ├── shared/         Cross-feature ports, persistence helpers, workspace-paths
│   │   └── features/       39 bounded contexts (one folder = one feature; each has a page in docs/features/)
│   │
│   ├── renderer/           Angular 21 SPA (TS → dist/renderer/)
│   │   ├── main.ts         bootstrapApplication
│   │   ├── styles.scss     M3 dark theme + --dv-* CSS tokens
│   │   ├── app/            All Angular components and services
│   │   ├── assets/         Images, icons, i18n JSON files
│   │   └── types/devia.d.ts Type declaration for window.devia (contextBridge)
│   │
│   ├── shared/             Cross-process code — NO Electron imports here
│   │   ├── contracts/      devia-bridge.ts, ipc-channels.ts, events.ts
│   │   └── domain/         Plain domain types (no logic, no side effects)
│   │
│   └── libs/               @devia/ui (components) and @devia/styles (tokens), consumed from source
│
├── build/                  electron-builder resources (icon, macOS entitlements)
├── scripts/                postinstall (native rebuild), audit gate, release manifest, copy-assets (wasm + .sql → dist)
├── tools/                  i18n parity, scss token check, agent e2e harness, code-graph oracle + bench
├── tests/                  Visual-regression and MCP smoke scenarios
├── docs/                   SOURCE OF TRUTH for what Devia does and does NOT do (English): features/, architecture/, reference/, capabilities.md
├── NOTICE                  Third-party attribution (codegraph, tree-sitter grammars, cytoscape, …)
├── vitest.config.ts        Main-process test config (env: node)
├── vitest.angular.config.ts Renderer test config (env: jsdom + Angular)
├── tsconfig.json           Base TypeScript config (strict: true) + @devia/* paths
├── tsconfig.main.json      Main process (module: commonjs, rootDir src, includes src/main + src/shared)
└── tsconfig.app.json       Renderer (Angular, includes src/renderer + src/shared)

The compiled main process keeps a doubled `main/` on purpose: `dist/main/main/shell/main.js`.
```

---

## Process / IPC model

- **Main process** owns: agent CLI spawn (child_process/node-pty), filesystem persistence (`~/.devia-app/`), git, docker, shell exec.
- **Preload** (`src/main/shell/preload.ts`) exposes `window.devia` via `contextBridge`. Shape declared in `src/shared/contracts/devia-bridge.ts`, consumed via `src/renderer/types/devia.d.ts`. Never add to `window` directly — go through the bridge contract.
- **IPC channels** are centralized in `src/shared/contracts/ipc-channels.ts`. Never use string literals for channel names — add to the const object there.
- **Composition root** (`src/main/shell/composition-root.ts`) wires all features. New features register IPC handlers here.
- **Renderer** accesses the bridge exclusively through `ElectronApiService` (`src/renderer/app/core/services/electron-api.service.ts`). Never call `window.devia` directly in components.
- Adding an IPC channel: add to `IPC` in `ipc-channels.ts`, add the method to `devia-bridge.ts`, register the handler in the feature (wired in `composition-root.ts`), add the typed wrapper to `ElectronApiService`.

---

## Renderer architecture (src/renderer/app/)

The renderer is a **single-page Angular 21 app** with no NgModules, no RxJS (except where Angular itself requires it). All state flows through signals.

---

## Conventions

### TypeScript

- **Two tsconfigs**: `tsconfig.main.json` (main → CJS, `rootDir: src`, includes `src/main` + `src/shared`) and `tsconfig.app.json` (renderer → Angular, includes `src/renderer` + `src/shared`).
- `exactOptionalPropertyTypes: true` everywhere. Never assign `undefined` to an optional field; omit it instead.
- `strictNullChecks`, `noImplicitAny`, `noImplicitOverride` — all on.

### Angular

- **Standalone components only.** No NgModules.
- **Signals everywhere**: `signal()`, `computed()`, `input()`, `output()`. No `BehaviorSubject` where a signal suffices.
- **OnPush change detection** on every component.
- **Material 3 tokens**: use `--dv-*` CSS custom properties defined in `src/renderer/styles.scss`. Never hardcode colors.
- **No `window.devia` in components**: go through `ElectronApiService`.
- **i18n**: all user-visible strings go through `| translate` pipe and live in `src/renderer/assets/i18n/*.json`, in all 11 languages ([docs/reference/i18n.md](docs/reference/i18n.md)).

### Main process

- **i18n in main**: user-visible text comes from the same JSON files through `mainText` / the injected translator; agent-facing text is not translated.

- **Feature isolation**: everything inside `src/main/features/<x>/` is private to that feature. Cross-feature collaboration goes through ports in `src/main/shared/ports/`.
- **`systemPromptStrategy` required**: every `RuntimeAgentDef` must declare `'argv' | 'stdin-prepend' | 'unsupported'`. A startup assertion warns if a CLI adapter uses `'unsupported'`.
- **IPC handlers** registered once in `composition-root.ts`. Never use raw string channel names.
- **Kill on cancel**: Windows spawns via `cmd.exe` shim use `taskkill /T /F /PID` to kill the full process tree (UC-FIX-003).

### Shared

- **No Electron imports in `src/shared/`** — it must stay portable between main and renderer.
- **No Node.js APIs in `src/shared/domain/`** — pure TypeScript types and pure functions only.

### Security guards (implemented, do not revert)

- `resolveInsideWorkspace()` before any fs operation on user-supplied paths.
- `parsePersistedSession()` at every session read/write boundary.
- `classifyDetectionError()` strips host paths from agent detection errors before IPC.
- Prompt-pack scanner uses `lstatSync` + `isSymbolicLink()` guard.
- `isForeignEvent()` strict filter in `consumeAgentEvent` (runId mismatch drops event).
- The main window never navigates away from the app page (`navigationVerdict`), and untrusted HTML only reaches the DOM through `sanitizeUntrustedHtml`.
- Audit log uses timestamped rotation (`audit.log.<isoTs>.jsonl`) — never overwrites history.
- `checkOutboundFile()` (roots + `realpath` + `SECRET_PATH_PATTERNS` denylist) in the `devia-ui` server AND again in main (`RunFileGate`) before any file leaves through the chat relay (S-32). The denylist is a code constant, never a setting.
- **Security guards (implemented, do not revert).** The full list with code locations is [architecture/security-guards](docs/architecture/security-guards.md). `devia_send_file` is an exfiltration channel: never relax its layered defences; the secret denylist is a code constant, never a setting.

### Comments

Write no comments by default. Only document non-obvious _why_: hidden constraints, workarounds, invariants. Never document _what_ the code does.

---

## Git workflow (binding for every human and every agent)

| Branch | Role | How code gets in |
| --- | --- | --- |
| `main` | Release delivery branch. Only finished batches of fixes/features. | **Only** by a PR `dev` → `main`. Never a direct commit, never a feature branch straight into it. |
| `dev` | Consolidation branch for finished features and fixes. | **Only** by PR (`feature/*`, `fix/*`, `docs/*`, … → `dev`). Never a direct commit. |
| `feature/*`, `fix/*`, `docs/*`, … | Where ALL development happens, feature or fix alike. | Always created from the current `dev`, and merged back into `dev` by PR. |

- **Agents create their own work branch.** With a single agent and no pane, the agent creates `feature/<slug>` or `fix/<slug>` (or the older `feat/`) from the current `dev`, and the work returns to `dev` by PR. It never commits on `dev` or `main`. A repository without a `dev` branch works the same way from `main`/`master` (githubflow). Worktrees belong to Devia, which creates them for split panes (several sessions at once in one project) and for workers when the main agent delegates a kanban task to another agent: an agent never runs `git worktree add/remove/prune` and never deletes a branch it did not create.
- **Never develop in a checkout where Devia is running.** The maintainer's checkout (`/Users/dherrero/repos/devia-app`) is the copy they build and run the app from: it must be on `dev`, clean and compilable when they build. An agent working there creates its branch, commits in coherent steps, and says so when it leaves; for long or risky work it asks for a pane or a separate worktree made by the user.
- **Never leave work in progress uncommitted in a tree the app builds from.** `tsconfig.main.json` compiles everything under `src/main`: an untracked, half-written file or a dirty `queries.ts` breaks `npm run build` and therefore the whole app. Partial work lives on a feature branch in its worktree, committed in coherent steps.
- Commits are local until the user says to push. An agent never pushes, never opens or merges a PR and never touches `main`/`dev` without an explicit request.
- Commit messages follow Conventional Commits (`release.yml` bumps the version from them).
- Branch names: `feature/<slug>` (new functionality), `fix/<slug>`, `refactor/<slug>`, `docs/<slug>`, `chore/<slug>` (tooling, deps, scripts); the older `feat/<slug>` form is also accepted.
- Never bypass hooks (`--no-verify`, `--no-gpg-sign`) without explicit user authorization.

### Devia must keep working after every change (definition of done)

A task is not done until, in the worktree of its branch, all of this passes with the real output read:

```bash
npm run typecheck   # both tsconfigs
npm run build       # main (CJS) + renderer (compiles the Angular templates, which typecheck does not)
npm test            # main + renderer + libs suites
npm run lint
```

- Anything that ships in the packaged app (new runtime dependency, wasm/asset, worker or MCP entry file) additionally needs `npm run pack:dir` and a launch of the unpacked app once before its PR; assets are copied to `dist` by `scripts/copy-assets.cjs`.
- Before a PR to `dev`: rebase or merge the latest `dev` into the branch, repeat the gate above, and start the app (`npm run dev` after `npm run build`) to confirm it opens and the touched feature works. Say plainly what was and was not verified.
- If a change cannot be finished in one sitting, it stays on its branch; `dev` and `main` must never be left in a state that does not build.

---

## Testing

```bash
npm run test:main      # Vitest (node env) — src/main + src/shared + tools **/*.test.ts
npm run test:renderer  # Vitest (jsdom + @analogjs/vitest-angular) — src/renderer/**/*.spec.ts
npm run test:libs      # Vitest (happy-dom) — @devia/ui specs
npm test               # All three suites
npm run test:coverage  # Main-process coverage report; thresholds in vitest.config.ts only ratchet UP
npm run typecheck      # tsc --noEmit on both tsconfigs (does NOT compile Angular templates — `npm run build` does)
```

- **Main process tests**: pure unit tests with in-memory fakes. Never mock real CLIs (Claude, Codex, etc.).
- **Renderer tests**: Angular TestBed via `@analogjs/vitest-angular`. Setup in `src/renderer/test-setup.ts`.
- **Coverage thresholds**: set in `vitest.config.ts` just under the measured numbers. Never lower one to make a build green.

---

## Build & run

A single npm project at the repository root (Node `>=26.13.0` (Node 26 LTS), see `.nvmrc`). There is no monorepo tooling: every script below is plain `tsc` / `ng` / `vitest` / `electron-builder`. `package.json` is both the project manifest and the electron-builder config (`build` field); only what the main process needs at runtime (`electron-updater`, `node-pty`, `web-tree-sitter`, `zod`, `@agentclientprotocol/sdk`) is in `dependencies` (what gets packaged) — everything the Angular build bundles is a `devDependency` on purpose.

```bash
npm install
npm run dev            # tsc watch (main) + ng build watch (renderer) + electron --dev (DevTools; data in ~/.devia-app-dev)
npm run dev:live       # same, but the renderer is served by `ng serve` on :4300 (hot reload)
npm run start          # build, then electron without --dev
npm run build          # main (CJS) + renderer (production)
npm run typecheck      # tsc --noEmit on tsconfig.main.json + tsconfig.app.json
npm run lint           # eslint over src/main, src/shared, src/renderer, tools
npm test               # main + renderer + libs suites
npm run pack           # electron-builder for the current OS (signs if a Developer ID is in the keychain)
npm run pack:dir       # unpacked, UNSIGNED app in release/ — quickest way to test packaging
npm run pack:win|pack:mac|pack:linux
npm run audit:runtime  # npm audit gate for packaged dependencies
```

**`npm run dev` / `dev:live` do not see the everyday data.** They pass `--dev`, which keeps everything in `~/.devia-app-dev/` (and its own `userData`), so a first run asks for the workspace and shows no chats, memory or kanban. Nothing is lost: the installed app and `npm start` keep using `~/.devia-app/`. Say so whenever you ask a person to try a change with their real projects.

**Iteration loop**: `npm run dev` runs `tsc --watch` (main), `ng build --watch` (renderer) and `electron` in parallel. Renderer changes → Ctrl+R. Main changes → kill + restart `npm run dev` (or run `npm run watch:main` alone in a side terminal and relaunch electron manually).

**Startup race (S-25, cost hours to diagnose):** because those three run IN PARALLEL, electron boots in a couple of seconds while the initial `tsc` pass takes much longer — so a fresh `npm run dev` after main-process changes loads the PREVIOUS `dist/main`, and the main process does NOT hot-reload. Symptom: the renderer shows your new code while main behaves like the old build (e.g. a new bundled MCP server never reaches the agent). **Run `npm run build` FIRST, then `npm run dev`.** To confirm which build main is actually running, check an artefact it writes — e.g. `.claude/settings.local.json` should list `mcp__devia-ui` once S-25 is live.

---

**Rule for everything agent-facing:** this file is for people developing Devia; a user who installs the app never has it. Whatever an agent must know or obey at runtime (plan-mode limits, tool names, harness delivery) must travel through what Devia itself sends (the composed system prompt, the per-turn block, `session/new`, the mapper) and be covered by a test, never live only here or in any file of this repository.

---

## Documentation is part of the change (binding)

`docs/` is the source of truth for what Devia does and does NOT do. It is written in English and read mostly by AI agents (including agents analysing Devia from other projects), so it must stay accurate.

- Every new feature, and every change to an existing feature, MUST update in the SAME PR: its page `docs/features/<name>.md`, its row in `docs/capabilities.md`, and the index in `docs/README.md`. Removing or deprecating a capability updates the same three places (`Status:` and a `Does NOT` entry).
- A new folder under `src/main/features/` needs its own `docs/features/<folder>.md` (`tools/docs-parity.test.ts` fails otherwise). Renderer-only or cross-cutting capabilities get their own page too.
- Pages follow the template `docs/features/_template.md` and the rules in `docs/CONVENTIONS.md`: English, dense, `path:symbol` references, `Does NOT` verified against the code, `UNVERIFIED:` for anything not checked, `Verified:` updated to the commit you checked against.
- Code wins over docs: when they disagree, fix the doc in the change that exposed it and note the discrepancy under `## Gotchas`.
- Do not copy detail into this file. Put it in `docs/` and link it; this file keeps conventions, workflow and one-line summaries.

---

## Language rules

- **AI-targeted files** (this file, `.claude/` content, sub-agent prompts, code comments, JSDoc): **English**.
- **Human-targeted files** (README.md, release notes): **Spanish**.
- **UI strings and error messages**: i18n keys, never literals (`en` is the reference).
- **Always reply to the user in Spanish.**

---

---

## Shell conventions

- **Never prefix commands with `cd <project-root> &&`** — the shell working directory is already set to the project root automatically. Write commands directly: `npx tsc --noEmit`, `npx vitest run`, `git status`, etc.
