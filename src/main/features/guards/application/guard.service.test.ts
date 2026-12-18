import { describe, expect, it } from 'vitest';

import { DEFAULT_GUARD_SETTINGS, normalizeGuardSettings, type GuardRule, type GuardSettings } from '../../../../shared/domain/guards';
import type { RunId } from '../../../../shared/domain/agent';
import type { AuditEntry } from '../../security/audit-log';
import { GuardService, type GuardTriggeredEvent } from './guard.service';

const RM = 'rm -rf /home/someone/secret-project-name';
const run = (runId = 'r1') => ({ runId: runId as RunId, project: 'proj', projectCheckout: '/work/proj', agentId: 'claude' });
const bash = (command: string) => ({ name: 'Bash', input: { command } });

function setup(over: { settings?: GuardSettings; project?: GuardRule[] } = {}) {
  let settings = over.settings ?? normalizeGuardSettings(undefined);
  const audit: AuditEntry[] = [];
  const events: GuardTriggeredEvent[] = [];
  const loads: string[] = [];
  const service = new GuardService({
    settings: () => settings,
    loadProjectRules: (dir) => { loads.push(dir); return over.project ?? []; },
    audit: { append: (e) => { audit.push(e); } },
  });
  service.onTriggered((e) => events.push(e));
  return { service, audit, events, loads, setSettings: (s: GuardSettings) => { settings = s; } };
}

const destructive = 'rm -rf /';

describe('GuardService', () => {
  it('a destructive call warns once: one audit entry with no content, one event with no content', () => {
    const { service, audit, events } = setup();
    const hits = service.inspect(run(), bash(destructive));
    expect(hits.map((h) => [h.ruleId, h.action])).toEqual([['destructive-shell', 'warn']]);
    expect(audit).toHaveLength(1);
    expect(audit[0]?.tool).toBe('guard:destructive-shell');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ project: 'proj', runId: 'r1', agentId: 'claude', ruleId: 'destructive-shell', action: 'warn', tool: 'Bash', kind: 'shell' });
    for (const out of [JSON.stringify(audit), JSON.stringify(events)]) expect(out).not.toContain('rm -rf');
  });

  it('never copies the command or a path into what it emits', () => {
    const { service, audit, events } = setup();
    service.inspect(run(), bash(RM));
    service.inspect(run(), { name: 'Write', input: { file_path: '/p/zzmarker/.env' } });
    for (const out of [JSON.stringify(audit), JSON.stringify(events)]) {
      expect(out).not.toContain('secret-project-name');
      expect(out).not.toContain('zzmarker');
    }
  });

  it('a harmless call does nothing', () => {
    const { service, audit, events } = setup();
    expect(service.inspect(run(), bash('npm test'))).toEqual([]);
    expect(audit).toEqual([]);
    expect(events).toEqual([]);
  });

  it('returns a stop hit when the rule is configured to stop', () => {
    const settings = normalizeGuardSettings({ rules: { 'destructive-shell': { enabled: true, action: 'stop' } } });
    const { service } = setup({ settings });
    expect(service.inspect(run(), bash(destructive))[0]?.action).toBe('stop');
  });

  it('with the master switch off nothing is evaluated, audited or sent', () => {
    const { service, audit, events, loads } = setup({ settings: { ...DEFAULT_GUARD_SETTINGS, enabled: false, rules: { ...DEFAULT_GUARD_SETTINGS.rules } } });
    expect(service.inspect(run(), bash(destructive))).toEqual([]);
    expect(audit).toEqual([]);
    expect(events).toEqual([]);
    expect(loads).toEqual([]);
  });

  it('a change in Settings applies to the very next call', () => {
    const { service, setSettings } = setup();
    expect(service.inspect(run(), bash(destructive))[0]?.action).toBe('warn');
    setSettings(normalizeGuardSettings({ rules: { 'destructive-shell': { enabled: true, action: 'stop' } } }));
    expect(service.inspect(run(), bash(destructive))[0]?.action).toBe('stop');
  });

  it('loads the project rules once per run, again for a new run', () => {
    const { service, loads } = setup();
    service.inspect(run('r1'), bash('ls'));
    service.inspect(run('r1'), bash('ls'));
    expect(loads).toEqual(['/work/proj']);
    service.inspect(run('r2'), bash('ls'));
    expect(loads).toHaveLength(2);
  });

  it('a project rule can add a stop on a built-in but never lower a stop', () => {
    const projectStop: GuardRule = { id: 'force-push', description: 'x', kind: 'shell', pattern: 'x', action: 'stop', builtin: false };
    const raised = setup({ project: [projectStop] });
    expect(raised.service.inspect(run(), bash('git push --force origin main'))[0]?.action).toBe('stop');
    const projectWarn: GuardRule = { ...projectStop, action: 'warn' };
    const settings = normalizeGuardSettings({ rules: { 'force-push': { enabled: true, action: 'stop' } } });
    const kept = setup({ settings, project: [projectWarn] });
    expect(kept.service.inspect(run(), bash('git push --force origin main'))[0]?.action).toBe('stop');
  });

  it('a project rule of its own matches and reports its description', () => {
    const own: GuardRule = { id: 'no-deploy', description: 'Deploys are done by CI', kind: 'shell', pattern: '\\bdeploy\\b', action: 'warn', builtin: false };
    const { service, events } = setup({ project: [own] });
    expect(service.inspect(run(), bash('./deploy now'))[0]?.ruleId).toBe('no-deploy');
    expect(events[0]?.description).toBe('Deploys are done by CI');
  });

  it('keeps the state per run: a read in one run does not excuse an edit in another; endRun frees it', () => {
    const settings = normalizeGuardSettings({ rules: { 'edit-without-read': { enabled: true, action: 'warn' } } });
    const { service } = setup({ settings });
    service.inspect(run('r1'), { name: 'Read', input: { file_path: '/p/a.ts' } });
    expect(service.inspect(run('r1'), { name: 'Edit', input: { file_path: '/p/a.ts' } })).toEqual([]);
    expect(service.inspect(run('r2'), { name: 'Edit', input: { file_path: '/p/a.ts' } }).map((h) => h.ruleId)).toEqual(['edit-without-read']);
    service.endRun('r1' as RunId);
    expect(service.inspect(run('r1'), { name: 'Edit', input: { file_path: '/p/a.ts' } }).map((h) => h.ruleId)).toEqual(['edit-without-read']);
  });

  it('a throwing loader, audit log or listener never throws out of inspect', () => {
    const service = new GuardService({
      settings: () => normalizeGuardSettings(undefined),
      loadProjectRules: () => { throw new Error('boom'); },
      audit: { append: () => { throw new Error('boom'); } },
    });
    service.onTriggered(() => { throw new Error('boom'); });
    expect(() => service.inspect(run(), bash(destructive))).not.toThrow();
    expect(service.inspect(run('r9'), bash(destructive)).map((h) => h.ruleId)).toEqual(['destructive-shell']);
  });

  it('a throwing settings reader means no guard, not a crash', () => {
    const service = new GuardService({ settings: () => { throw new Error('boom'); }, loadProjectRules: () => [], audit: { append: () => undefined } });
    expect(service.inspect(run(), bash(destructive))).toEqual([]);
  });
});
