/**
 * S-103: keeps the computer from idle-suspending while the footer switch is on,
 * so Telegram and routines keep working. The only owner of a sleep blocker.
 */
import { spawn } from 'node:child_process';
import { powerSaveBlocker } from 'electron';
import type { Feature, FeatureContext } from '../../shared/feature';
import type { ConfigRepository } from '../../shared/ports';
import type { ConfigChangeBus } from '../../shared/config-change-bus';
import { KeepAwakeService } from './application/keep-awake-service';
import { electronHold, helperHold } from './infrastructure/awake-holds';
import { registerKeepAwakeIpc } from './ipc/keep-awake.ipc';

export interface KeepAwakeFeatureDeps {
  config: ConfigRepository;
  configChanges: ConfigChangeBus;
  hasScheduledWork: () => boolean;
}

export interface KeepAwakeBuilt {
  readonly feature: Feature;
  /** Call when something that decides an untouched switch may have changed. */
  refresh(): void;
}

export function buildKeepAwakeFeature(deps: KeepAwakeFeatureDeps): KeepAwakeBuilt {
  let service: KeepAwakeService | null = null;
  const refresh = (): void => {
    service?.refresh();
  };

  const feature: Feature = {
    id: 'keep-awake',
    register(ctx: FeatureContext) {
      service = new KeepAwakeService({
        config: deps.config,
        holds: [
          electronHold(powerSaveBlocker),
          helperHold({
            platform: process.platform,
            parentPid: process.pid,
            spawn,
            warn: (message) => console.warn(message),
          }),
        ],
        hasScheduledWork: deps.hasScheduledWork,
        onChange: (status) => ctx.send('keepAwake:changed', status),
      });
      registerKeepAwakeIpc(ctx, service);
      deps.configChanges.subscribe(refresh);
    },
    onReady: refresh,
    onBeforeQuit() {
      service?.dispose();
      service = null;
    },
  };

  return { feature, refresh };
}
