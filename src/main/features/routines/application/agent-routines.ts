import type { Routine, RoutineAction, RoutineSchedule } from '../../../../shared/domain/routine';
import type { RoutineStore } from '../domain/ports';
import type { RoutinesHandlers } from '../ipc/routines.ipc';
import {
  checkAgentInput,
  checkCanWrite,
  checkOwnership,
  checkQuota,
  type PolicyResult,
} from '../domain/agent-routine-policy';

/**
 * S-96: the `devia_routines` tool, as the main process serves it. Every write goes through
 * the same handlers the panel uses (validation, `routines:changed`), after the agent policy.
 */

export type AgentRoutineOp = 'list' | 'create' | 'update' | 'set_enabled' | 'delete' | 'runs';

export interface AgentRoutinesCall {
  op: AgentRoutineOp;
  id?: string;
  name?: string;
  schedule?: RoutineSchedule;
  action?: RoutineAction;
  agentId?: string;
  isolate?: boolean;
  openPr?: boolean;
  enabled?: boolean;
}

export interface AgentRoutinesResult {
  text: string;
  isError?: boolean;
}

export interface AgentRoutinesPort {
  /** `ctx.project` is the session's project; nothing the agent passes can change it. */
  call(call: AgentRoutinesCall, ctx: { project: string; runKey?: string }): AgentRoutinesResult;
}

const ok = (value: unknown): AgentRoutinesResult => ({ text: typeof value === 'string' ? value : JSON.stringify(value) });
const fail = (text: string): AgentRoutinesResult => ({ text, isError: true });

function view(r: Routine): Record<string, unknown> {
  return {
    id: r.id,
    name: r.name,
    schedule: r.schedule,
    action: r.action,
    ...(r.agentId ? { agentId: r.agentId } : {}),
    ...(r.isolate ? { isolate: true } : {}),
    enabled: r.enabled,
    nextRunAt: r.nextRunAt,
    ...(r.lastRunAt !== undefined ? { lastRunAt: r.lastRunAt } : {}),
    createdBy: r.createdBy === 'agent' ? 'agent' : 'user',
    editable: r.createdBy === 'agent',
  };
}

export function createAgentRoutines(deps: {
  handlers: RoutinesHandlers;
  store: RoutineStore;
  now?: () => number;
}): AgentRoutinesPort {
  const now = deps.now ?? Date.now;

  const mine = (project: string): Routine[] => deps.store.listRoutines().filter((r) => r.project === project);
  const findMine = (project: string, id: string | undefined): Routine | undefined =>
    id ? mine(project).find((r) => r.id === id) : undefined;

  const first = (...checks: PolicyResult[]): PolicyResult => checks.find((c) => !c.ok) ?? { ok: true };

  function run(call: AgentRoutinesCall, ctx: { project: string; runKey?: string }): AgentRoutinesResult {
    switch (call.op) {
      case 'list':
        return ok(mine(ctx.project).map(view));

      case 'runs': {
        if (!findMine(ctx.project, call.id)) return fail('Unknown routine.');
        return ok(deps.store.listRuns(call.id as string));
      }

      case 'create': {
        if (!call.name || !call.schedule || !call.action) return fail('create needs name, schedule and action.');
        const verdict = first(
          checkCanWrite(ctx.runKey),
          checkAgentInput({ schedule: call.schedule, openPr: call.openPr }, now()),
          checkQuota(deps.store.listRoutines(), ctx.project),
        );
        if (!verdict.ok) return fail(verdict.reason);
        const saved = deps.handlers.save(
          {
            name: call.name,
            project: ctx.project,
            schedule: call.schedule,
            action: call.action,
            ...(call.agentId ? { agentId: call.agentId } : {}),
            ...(call.isolate === true ? { isolate: true } : {}),
            enabled: call.enabled ?? true,
          },
          { createdBy: 'agent' },
        );
        return ok(view(saved));
      }

      case 'update': {
        const existing = findMine(ctx.project, call.id);
        const verdict = first(checkCanWrite(ctx.runKey), checkOwnership(existing));
        if (!verdict.ok || !existing) return fail(verdict.ok ? 'Unknown routine.' : verdict.reason);
        const schedule = call.schedule ?? existing.schedule;
        const gap = checkAgentInput({ schedule, openPr: call.openPr }, now());
        if (!gap.ok) return fail(gap.reason);
        const saved = deps.handlers.save({
          id: existing.id,
          name: call.name ?? existing.name,
          project: existing.project,
          schedule,
          action: call.action ?? existing.action,
          ...((call.agentId ?? existing.agentId) ? { agentId: (call.agentId ?? existing.agentId) as string } : {}),
          ...((call.isolate ?? existing.isolate) === true ? { isolate: true } : {}),
          enabled: call.enabled ?? existing.enabled,
        });
        return ok(view(saved));
      }

      case 'set_enabled': {
        const existing = findMine(ctx.project, call.id);
        const verdict = first(checkCanWrite(ctx.runKey), checkOwnership(existing));
        if (!verdict.ok) return fail(verdict.reason);
        if (typeof call.enabled !== 'boolean') return fail('set_enabled needs enabled (true or false).');
        const updated = deps.handlers.setEnabled((existing as Routine).id, call.enabled);
        return updated ? ok(view(updated)) : fail('Unknown routine.');
      }

      case 'delete': {
        const existing = findMine(ctx.project, call.id);
        const verdict = first(checkCanWrite(ctx.runKey), checkOwnership(existing));
        if (!verdict.ok) return fail(verdict.reason);
        deps.handlers.remove((existing as Routine).id);
        return ok(`Deleted routine ${(existing as Routine).id}.`);
      }

      default:
        return fail(`Unknown op: ${String((call as { op?: unknown }).op)}`);
    }
  }

  return {
    call(call, ctx) {
      try {
        return run(call, ctx);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };
}
