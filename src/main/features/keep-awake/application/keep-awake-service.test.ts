import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_CONFIG, type DeviaConfig } from '../../../../shared/domain/config';
import { KeepAwakeService, type AwakeHold } from './keep-awake-service';

function fakeHold() {
  const hold = {
    active: false,
    starts: 0,
    start(): void {
      if (hold.active) return;
      hold.active = true;
      hold.starts++;
    },
    stop(): void {
      hold.active = false;
    },
  };
  return hold;
}

function setup(opts: { keepAwake?: boolean; telegram?: boolean; scheduled?: boolean; holds?: AwakeHold[] } = {}) {
  let cfg: DeviaConfig = {
    ...DEFAULT_CONFIG,
    ...(opts.keepAwake !== undefined && { keepAwake: opts.keepAwake }),
  };
  const state = { telegram: opts.telegram ?? false, scheduled: opts.scheduled ?? false };
  const config = {
    get: (): DeviaConfig => ({
      ...cfg,
      remoteControl: { ...cfg.remoteControl, telegram: { ...cfg.remoteControl.telegram, enabled: state.telegram } },
    }),
    set: vi.fn((partial: Partial<DeviaConfig>): DeviaConfig => (cfg = { ...cfg, ...partial })),
  };
  const hold = fakeHold();
  const onChange = vi.fn();
  const service = new KeepAwakeService({
    config,
    holds: opts.holds ?? [hold],
    hasScheduledWork: () => state.scheduled,
    onChange,
  });
  return { service, hold, config, state, onChange };
}

describe('KeepAwakeService', () => {
  it('starts the holds once however often it refreshes, and reports only changes', () => {
    const { service, hold, onChange, config } = setup({ telegram: true });
    service.refresh();
    service.refresh();
    expect(hold.active).toBe(true);
    expect(hold.starts).toBe(1);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ enabled: true, scheduledRoutines: false, telegram: true });
    expect(config.set).not.toHaveBeenCalled();
  });

  it('keeps exactly one hold through off and on again', () => {
    const { service, hold, config } = setup({ keepAwake: true });
    service.refresh();
    expect(service.setEnabled(false).enabled).toBe(false);
    expect(hold.active).toBe(false);
    expect(service.setEnabled(true).enabled).toBe(true);
    expect(hold.active).toBe(true);
    expect(hold.starts).toBe(2);
    expect(config.set).toHaveBeenLastCalledWith({ keepAwake: true });
  });

  it('releases an untouched switch when the scheduled work goes away', () => {
    const { service, hold, state } = setup({ scheduled: true });
    service.refresh();
    state.scheduled = false;
    service.refresh();
    expect(hold.active).toBe(false);
  });

  it('releases an untouched switch when Telegram is disabled', () => {
    const { service, hold, state } = setup({ telegram: true });
    service.refresh();
    state.telegram = false;
    service.refresh();
    expect(hold.active).toBe(false);
  });

  it('never starts after an explicit off', () => {
    const { service, hold } = setup({ keepAwake: false, telegram: true, scheduled: true });
    service.refresh();
    expect(hold.starts).toBe(0);
  });

  it('dispose releases every hold', () => {
    const { service, hold } = setup({ keepAwake: true });
    service.refresh();
    service.dispose();
    expect(hold.active).toBe(false);
  });

  it('a failing hold does not stop the others', () => {
    const good = fakeHold();
    const bad: AwakeHold = {
      start: () => { throw new Error('nope'); },
      stop: () => { throw new Error('nope'); },
    };
    const { service } = setup({ keepAwake: true, holds: [bad, good] });
    expect(service.refresh().enabled).toBe(true);
    expect(good.active).toBe(true);
    service.dispose();
    expect(good.active).toBe(false);
  });
});
