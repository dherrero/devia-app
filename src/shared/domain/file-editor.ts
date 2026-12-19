export const FILE_EDITOR_MAX_BYTES = 1_048_576;

export type FileReadResult =
  | { ok: true; content: string; mtimeMs: number }
  | { ok: false; reason: 'outside' | 'not_found' | 'binary' | 'too_large' | 'error' };

export type FileWriteResult =
  | { ok: true; mtimeMs: number }
  | { ok: false; reason: 'outside' | 'not_found' | 'conflict' | 'too_large' | 'error' };
