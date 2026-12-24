import type { ConfigRepository } from '../../../shared/ports';
import { resolveKeepAwake, type KeepAwakeStatus } from '../../../../shared/domain/keep-awake';

/** One way of holding the computer awake. Both calls are idempotent. */
export interface AwakeHold {
  start(): void;
  stop(): void;
}

export interface KeepAwakeServiceDeps {
  config: Pick<ConfigRepository, 'get' | 'set'>;
  holds: readonly AwakeHold[];
  hasScheduledWork: () => boolean;
  onChange: (status: KeepAwakeStatus) => void;
}

export class KeepAwakeService {
  private published: KeepAwakeStatus | null = null;

  constructor(private readonly deps: KeepAwakeServiceDeps) {}

  status(): KeepAwakeStatus {
    const config = this.deps.config.get();
    const telegram = config.remoteControl.telegram.enabled;
    const scheduledRoutines = this.deps.hasScheduledWork();
    return {
      enabled: resolveKeepAwake(config.keepAwake, telegram, scheduledRoutines),
      scheduledRoutines,
      telegram,
    };
  }

  refresh(): KeepAwakeStatus {
    const next = this.status();
    this.apply(next.enabled ? 'start' : 'stop');
    const last = this.published;
    if (
      !last ||
      last.enabled !== next.enabled ||
      last.scheduledRoutines !== next.scheduledRoutines ||
      last.telegram !== next.telegram
    ) {
      this.published = next;
      this.deps.onChange(next);
    }
    return next;
  }

  setEnabled(on: boolean): KeepAwakeStatus {
    this.deps.config.set({ keepAwake: on });
    return this.refresh();
  }

  dispose(): void {
    this.apply('stop');
  }

  private apply(action: keyof AwakeHold): void {
    for (const hold of this.deps.holds) {
      try {
        hold[action]();
      } catch (err: unknown) {
        console.warn(`[keep-awake] ${action} failed:`, err instanceof Error ? err.message : String(err));
      }
    }
  }
}
