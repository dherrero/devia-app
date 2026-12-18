import type { FeatureContext } from '../../../shared/feature';
import type { ConfigRepository } from '../../../shared/ports';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import { resolveInsideWorkspace } from '../../../shared/workspace-paths';
import {
  parseProjectVerification,
  type ProjectVerification,
  type VerificationConfig,
} from '../../../../shared/domain/verification';

export function readVerification(config: ConfigRepository, abs: string): ProjectVerification | null {
  const entry = config.get().verification?.projects[abs];
  return entry === undefined ? null : (parseProjectVerification(entry) ?? null);
}

/** The only writer of `verification` in the config: validates, never merges half a value. */
export function writeVerification(
  config: ConfigRepository,
  abs: string,
  value: unknown,
): { ok: boolean; error?: string } {
  const projects: VerificationConfig['projects'] = { ...(config.get().verification?.projects ?? {}) };
  if (value === null) {
    delete projects[abs];
  } else {
    const parsed = parseProjectVerification(value);
    if (!parsed) return { ok: false, error: 'invalid_verification' };
    projects[abs] = parsed;
  }
  config.set({ verification: { projects } });
  return { ok: true };
}

export function registerVerificationIpc(ctx: FeatureContext, config: ConfigRepository): void {
  const toAbs = (rel: string): string | null => {
    try {
      return resolveInsideWorkspace(config, rel).abs;
    } catch {
      return null;
    }
  };
  ctx.ipc.handle(IPC.verificationGet, (_e, rel: string) => {
    const abs = toAbs(rel);
    return abs ? readVerification(config, abs) : null;
  });
  ctx.ipc.handle(IPC.verificationSet, (_e, rel: string, value: unknown) => {
    const abs = toAbs(rel);
    if (!abs) return { ok: false, error: 'invalid_project' };
    return writeVerification(config, abs, value);
  });
}
