import type { FeatureContext } from '../../../shared/feature';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { FileReadResult, FileWriteResult } from '../../../../shared/domain/file-editor';
import type { FileEditor } from '../domain/ports';

export interface FileEditorIpcDeps {
  editor: FileEditor;
}

export function registerFileEditorIpc(ctx: FeatureContext, deps: FileEditorIpcDeps): void {
  ctx.ipc.handle(
    IPC.fileRead,
    (_e, project: unknown, relPath: unknown): Promise<FileReadResult> => {
      if (typeof project !== 'string' || typeof relPath !== 'string') {
        return Promise.resolve({ ok: false, reason: 'error' });
      }
      return deps.editor.read(project, relPath);
    },
  );
  ctx.ipc.handle(
    IPC.fileWrite,
    (
      _e,
      project: unknown,
      relPath: unknown,
      content: unknown,
      expectedMtimeMs: unknown,
    ): Promise<FileWriteResult> => {
      if (
        typeof project !== 'string' ||
        typeof relPath !== 'string' ||
        typeof content !== 'string' ||
        typeof expectedMtimeMs !== 'number'
      ) {
        return Promise.resolve({ ok: false, reason: 'error' });
      }
      return deps.editor.write(project, relPath, content, expectedMtimeMs);
    },
  );
}
