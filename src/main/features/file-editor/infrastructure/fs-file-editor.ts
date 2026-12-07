import * as fs from 'node:fs';
import * as path from 'node:path';

import type { ConfigRepository } from '../../../shared/ports';
import { isPathContained } from '../../../shared/workspace-paths';
import {
  FILE_EDITOR_MAX_BYTES,
  type FileReadResult,
  type FileWriteResult,
} from '../../../../shared/domain/file-editor';
import type { FileEditor } from '../domain/ports';

const BINARY_SNIFF_BYTES = 8192;

type Resolved = { ok: true; real: string } | { ok: false; reason: 'outside' | 'not_found' | 'error' };

export class FsFileEditor implements FileEditor {
  constructor(private readonly config: ConfigRepository) {}

  async read(project: string, relPath: string): Promise<FileReadResult> {
    const resolved = await this.resolve(project, relPath);
    if (!resolved.ok) return resolved;
    try {
      const stat = await fs.promises.stat(resolved.real);
      if (!stat.isFile()) return { ok: false, reason: 'error' };
      if (stat.size > FILE_EDITOR_MAX_BYTES) return { ok: false, reason: 'too_large' };
      const buf = await fs.promises.readFile(resolved.real);
      if (buf.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return { ok: false, reason: 'binary' };
      return { ok: true, content: buf.toString('utf8'), mtimeMs: stat.mtimeMs };
    } catch (err) {
      return { ok: false, reason: isNotFound(err) ? 'not_found' : 'error' };
    }
  }

  async write(
    project: string,
    relPath: string,
    content: string,
    expectedMtimeMs: number,
  ): Promise<FileWriteResult> {
    if (Buffer.byteLength(content, 'utf8') > FILE_EDITOR_MAX_BYTES) {
      return { ok: false, reason: 'too_large' };
    }
    const resolved = await this.resolve(project, relPath);
    if (!resolved.ok) return resolved;

    const tmp = path.join(
      path.dirname(resolved.real),
      `.${path.basename(resolved.real)}.devia-tmp-${process.pid}`,
    );
    try {
      const stat = await fs.promises.stat(resolved.real);
      if (!stat.isFile()) return { ok: false, reason: 'error' };
      if (stat.mtimeMs !== expectedMtimeMs) return { ok: false, reason: 'conflict' };
      await fs.promises.writeFile(tmp, content, { encoding: 'utf8', mode: stat.mode & 0o7777 });
      await fs.promises.rename(tmp, resolved.real);
      const after = await fs.promises.stat(resolved.real);
      return { ok: true, mtimeMs: after.mtimeMs };
    } catch (err) {
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
      return { ok: false, reason: isNotFound(err) ? 'not_found' : 'error' };
    }
  }

  private async resolve(project: string, relPath: string): Promise<Resolved> {
    const { workspaceRoot } = this.config.get();
    if (!workspaceRoot) return { ok: false, reason: 'error' };
    const root = path.resolve(workspaceRoot);
    const projectRoot = path.resolve(root, project);
    const worktrees = path.join(path.resolve(this.config.deviaDir()), 'worktrees');
    const inWorkspace = isPathContained(projectRoot, root);
    const inWorktree = projectRoot !== worktrees && isPathContained(projectRoot, worktrees);
    if (!inWorkspace && !inWorktree) return { ok: false, reason: 'outside' };
    const abs = path.resolve(projectRoot, relPath);
    if (!isPathContained(abs, projectRoot)) return { ok: false, reason: 'outside' };
    try {
      const [realProject, real] = await Promise.all([
        fs.promises.realpath(projectRoot),
        fs.promises.realpath(abs),
      ]);
      if (!isPathContained(real, realProject)) return { ok: false, reason: 'outside' };
      return { ok: true, real };
    } catch (err) {
      return { ok: false, reason: isNotFound(err) ? 'not_found' : 'error' };
    }
  }
}

function isNotFound(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}
