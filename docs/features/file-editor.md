# File editor

Status: in progress (S-78)
Verified: UNVERIFIED

## Purpose

Edit a single project file from Devia without an IDE and without spending agent tokens.

## Does

- `FsFileEditor` (`src/main/features/file-editor/infrastructure/fs-file-editor.ts`) reads and writes one UTF-8 file inside a project. Every call resolves the project against the workspace root and the file against the project, then `realpath`s both: anything outside (`..`, absolute paths, symlinks that leave the project) is `outside`.
- `read` returns `{content, mtimeMs}`; binary files (a NUL byte in the first 8 KB) are `binary`, files over 1 MiB are `too_large`.
- `write` needs the `mtimeMs` of the last read/write: a different mtime is `conflict` and nothing is written. The write is atomic (temp file in the same folder + rename), keeps the file mode and line endings, never creates a missing file (`not_found`).

## Does NOT

- Does NOT autosave, create, rename or delete files, offer LSP/completion, preview Markdown or open binaries and images.
- Does NOT handle encodings other than UTF-8.

## Entry points

- `src/main/features/file-editor/index.ts` — wiring
- `src/main/features/file-editor/infrastructure/fs-file-editor.ts:FsFileEditor`
- `src/main/features/file-editor/ipc/file-editor.ipc.ts` — IPC (arguments type-checked)
- `src/shared/domain/file-editor.ts` — result types and `FILE_EDITOR_MAX_BYTES`

## IPC / MCP surface

- `file:read`, `file:write` (`readFile` / `writeFile` on the bridge).

## Persistence

None.

## Config

None.

## Gotchas

- The mtime check is compared with strict equality on `stat.mtimeMs`; a file touched without content change still counts as a conflict.

## Tests

`src/main/features/file-editor/infrastructure/fs-file-editor.test.ts`.

## Related

[project-tree.md](project-tree.md), [security.md](security.md)
