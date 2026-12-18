import type { FileReadResult, FileWriteResult } from '../../../../shared/domain/file-editor';

export interface FileEditor {
  read(project: string, relPath: string): Promise<FileReadResult>;
  write(
    project: string,
    relPath: string,
    content: string,
    expectedMtimeMs: number,
  ): Promise<FileWriteResult>;
}
