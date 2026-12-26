# File editor

Status: implemented (S-78)
Verified: UNVERIFIED (unit tests green; not yet run in the packaged app)

## Purpose

Edit a single project file from Devia without an IDE and without spending agent tokens.

## Does

- `FsFileEditor` (`src/main/features/file-editor/infrastructure/fs-file-editor.ts`) reads and writes one UTF-8 file inside a project. Every call resolves the project against the workspace root and the file against the project, then `realpath`s both: anything outside (`..`, absolute paths, symlinks that leave the project) is `outside`. A project root must be inside the workspace root or inside `<deviaDir>/worktrees/` (split-pane session worktrees, which the tree also shows); the worktrees folder itself is not a project.
- `read` returns `{content, mtimeMs}`; binary files (a NUL byte in the first 8 KB) are `binary`, files over 1 MiB are `too_large`.
- `write` needs the `mtimeMs` of the last read/write: a different mtime is `conflict` and nothing is written. The write is atomic (temp file in the same folder + rename), keeps the file mode and line endings, never creates a missing file (`not_found`). Content over 1 MiB is `too_large`.
- Renderer: a click on a file in the right-rail tree (`project-tree.component.ts:onFileOpen`) opens it through `EditorTabsService` (`src/renderer/app/features/file-editor/editor-tabs.service.ts`), which keeps one tab per `(project, path)` with `content`, `savedContent`, `mtimeMs`, `conflict` and `error`. `ChatPanelComponent` shows the `editor` view (`ChatView`) on every successful open; the header's Editor tab exists only while a file is open, and closing the last file returns to the chat.
- `EditorViewComponent` (`editor-view/`) draws the file tabs (unsaved dot, close with a native `window.confirm` when dirty), the conflict banner (**Reload from disk** / **Keep my version**), save errors and a Save button. `CodeEditorComponent` (`code-editor/`) wraps CodeMirror 6 (line numbers, history, search, bracket matching, `Mod-s` emits `save`); languages load lazily through `languageForPath` (ts/tsx/js/jsx/mjs/cjs, json, css/scss, html, md, py, yml/yaml; anything else is plain text). Colours come from `--dv-*` tokens.
- Keeping my version re-reads the disk mtime and saves again; reloading drops the edits. After a successful save the tree refreshes and `AppStateService.refreshGit` runs (`EditorTabsService.savedCount`).
- Shift+click on a file in the tree keeps the previous behaviour: it focuses the file in the Changes (diff) view.
- Each tab keeps its own editor state (undo history, selection), so undo never brings one file's text into another.
- Unsaved files hold back closing, quitting and reloading: main asks whether to discard them (`will-prevent-unload`). "Restart to update" refuses while a file is unsaved (on Windows/Linux the installer would start before the question).

## Does NOT

- Does NOT autosave, create, rename or delete files, offer LSP/completion, preview Markdown or open binaries and images.
- Does NOT handle encodings other than UTF-8.
- Does NOT filter tabs by project: files opened in other projects stay in the tab bar (tooltip shows `project/path`).
- Does NOT watch the disk: a conflict is only detected when saving.

## Entry points

- `src/main/features/file-editor/index.ts` — wiring
- `src/main/features/file-editor/infrastructure/fs-file-editor.ts:FsFileEditor`
- `src/main/features/file-editor/ipc/file-editor.ipc.ts` — IPC (arguments type-checked)
- `src/shared/domain/file-editor.ts` — result types and `FILE_EDITOR_MAX_BYTES`
- `src/renderer/app/features/file-editor/` — `editor-tabs.service.ts`, `editor-view/`, `code-editor/`

## IPC / MCP surface

- `file:read`, `file:write` (`readFile` / `writeFile` on the bridge).

## Persistence

None.

## Config

None.

## Gotchas

- CodeMirror packages are `devDependencies` (the Angular build bundles them); `@lezer/highlight` is a direct dev dependency for the highlight tags. The initial bundle is unchanged; the editor lives in the chat route chunk and each language is its own lazy chunk.
- The mtime check is compared with strict equality on `stat.mtimeMs`; a file touched without content change still counts as a conflict.

## Tests

`src/main/features/file-editor/infrastructure/fs-file-editor.test.ts`; renderer specs next to each component/service under `src/renderer/app/features/file-editor/`, `chat-panel.editor.spec.ts`, `project-tree.component.spec.ts`, `tree-node.component.spec.ts`.

## Related

[project-tree.md](project-tree.md), [security.md](security.md)
