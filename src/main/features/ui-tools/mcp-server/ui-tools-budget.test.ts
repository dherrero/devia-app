import { describe, expect, it } from 'vitest';

import { UI_TOOL_NAMES } from '../../../../shared/domain/ui-tools';
import { resolveAdvertisedUiTools } from '../../../../shared/domain/ui-tools-policy';
import { advertisedUiTools } from './tool-registry';

/**
 * `devia-ui` is delivered to EVERY run, so its advertised schemas sit in the
 * agent's cached prompt prefix on every single turn. This test is the guard
 * that stops a new tool from quietly inflating that prefix.
 *
 * Measured in characters of the serialised `tools/list` payload, which is what
 * actually travels. The rule of thumb used to set the caps is ~3.5 chars per
 * token — the same order of magnitude confirmed empirically in S-16 T-189,
 * where `--disallowedTools` was shown to exclude a tool's DEFINITION (not just
 * its use) and dropping `Workflow` saved ~4.5k tokens per turn.
 *
 * If a change trips one of these, the answer is to narrow the default policy
 * (`ui-tools-policy.ts`), not to raise the cap without a note saying why.
 */
/**
 * S-59: `devia_wait` is the first tool since `skill` that is on by default in plan AND apply, so
 * `plan`, `planWithSendFile`, `apply` and `planWithAssign` each grew by its ~351 chars (~100
 * tokens) plus headroom (+400). That is the price of replacing a `sleep` in Bash that the
 * idle watchdog kills at 5 minutes; the schema is kept to one short description and two bare fields.
 */
const CAPS = {
  /** Measured at introduction: 2891 chars (~830 tokens); 3056 at S-32; 3208 at S-64 (+~110 for ask_user `context`, so approvals show what they approve). */
  plan: 3_700,
  /**
   * Plan mode WITH a connected chat (S-32): 3494 chars measured. `send_file`
   * is kept in plan mode on purpose — sending a file that already exists is
   * read-only, and "send me that report" is the main remote use case — so it
   * gets its own cap instead of bending `plan`. Its schema costs ~438 chars
   * (~125 tokens), paid ONLY on runs that relay to a chat (remote runs or the
   * desktop mirror with the bot connected); every other plan run is unchanged.
   */
  planWithSendFile: 4_100,
  /** Measured at introduction: 4180 chars (~1200 tokens). */
  apply: 5_200,
  /**
   * Everything at once — never advertised in practice, but the ceiling.
   * Measured at S-32: 4982 chars without `send_file`, 5420 with it (+438
   * chars, its schema is kept bare). Raised to 6100 for `spawn_agent` (S-56, ~450
   * chars): opt-in, so no default run grows. Raised to 6600 for
   * `assign_agents` (S-56 T9, ~450 chars), also opt-in. Raised to 7100 for
   * `review_dual` (S-69, ~470 chars: measured 7064), opt-in as well. Raised to 7900 for
   * `routines` (S-96, ~740 chars: measured 7804), opt-in as well. Raised to 8200 for
   * `devia_wait` (S-59, ~350 chars: measured 8155): unlike the others it is on by default, so the
   * plan/apply caps above are checked separately.
   */
  all: 8_200,
  /**
   * S-56: `spawn_agent` is opt-in (feature on AND 2+ usable agents), so a plain
   * apply run never pays for it. With it, an apply run must still fit this cap.
   */
  applyWithSpawn: 5_300,
  /**
   * S-69: `review_dual` is opt-in (feature on, project mode not `off`, 2+ usable agents),
   * so a plain apply run never pays for it. With it, an apply run must still fit this cap.
   */
  applyWithDual: 5_200,
  /** S-56 T9: plan mode with `assign_agents` (opt-in) still fits its own cap. */
  planWithAssign: 4_300,
  /** S-96: `routines` is opt-in (the runner turns it on), so a plain apply run never pays for it. */
  applyWithRoutines: 5_700,
} as const;

function payloadSize(names: readonly (typeof UI_TOOL_NAMES)[number][]): number {
  return JSON.stringify(advertisedUiTools(names)).length;
}

describe('advertised tool-schema budget', () => {
  it('apply with routines (opt-in) fits its own cap', () => {
    const tools = resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true, canManageRoutines: true });
    expect(tools).toContain('routines');
    expect(payloadSize(tools)).toBeLessThanOrEqual(CAPS.applyWithRoutines);
  });

  it.each([
    ['plan', CAPS.plan],
    ['apply', CAPS.apply],
  ] as const)('%s stays under %i chars', (mode, cap) => {
    const size = payloadSize(resolveAdvertisedUiTools({ mode, isRemote: false, delivered: true }));
    expect(size).toBeLessThanOrEqual(cap);
  });

  it('apply with a connected chat (send_file) still fits the apply cap', () => {
    const size = payloadSize(
      resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true, canSendFiles: true }),
    );
    expect(size).toBeLessThanOrEqual(CAPS.apply);
  });

  it('plan with a connected chat (send_file) fits its own explicit cap', () => {
    const tools = resolveAdvertisedUiTools({ mode: 'plan', isRemote: false, delivered: true, canSendFiles: true });
    expect(tools).toContain('send_file');
    expect(payloadSize(tools)).toBeLessThanOrEqual(CAPS.planWithSendFile);
    // The tool is the only difference from a plain plan run: ~438 chars today.
    const plain = resolveAdvertisedUiTools({ mode: 'plan', isRemote: false, delivered: true });
    expect(payloadSize(tools) - payloadSize(plain)).toBeLessThanOrEqual(500);
  });

  it('apply with spawn_agent (S-56) fits its own cap, and a run without it is unchanged', () => {
    const plain = payloadSize(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true }));
    const withSpawn = resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true, canSpawnAgents: true });
    expect(withSpawn).toContain('spawn_agent');
    expect(payloadSize(withSpawn)).toBeLessThanOrEqual(CAPS.applyWithSpawn);
    expect(plain).toBeLessThanOrEqual(CAPS.apply);
  });

  it('apply with review_dual (S-69) fits its own cap, and a run without it is unchanged', () => {
    const plain = payloadSize(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true }));
    const withDual = resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true, canDualReview: true });
    expect(withDual).toContain('review_dual');
    expect(payloadSize(withDual)).toBeLessThanOrEqual(CAPS.applyWithDual);
    expect(payloadSize(withDual) - plain).toBeLessThanOrEqual(500);
    expect(plain).toBeLessThanOrEqual(CAPS.apply);
  });

  it('plan with assign_agents (S-56) fits its own cap, and a plan run without it is unchanged', () => {
    const plain = payloadSize(resolveAdvertisedUiTools({ mode: 'plan', isRemote: false, delivered: true }));
    const withAssign = resolveAdvertisedUiTools({ mode: 'plan', isRemote: false, delivered: true, canAssignAgents: true });
    expect(withAssign).toContain('assign_agents');
    expect(payloadSize(withAssign)).toBeLessThanOrEqual(CAPS.planWithAssign);
    expect(plain).toBeLessThanOrEqual(CAPS.plan);
  });

  it('the whole surface stays under the ceiling', () => {
    expect(payloadSize([...UI_TOOL_NAMES])).toBeLessThanOrEqual(CAPS.all);
  });

  it('a remote run pays only for the three non-interactive tools', () => {
    const remote = resolveAdvertisedUiTools({ mode: 'apply', isRemote: true, delivered: true });
    const desktop = resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true });
    expect(payloadSize(remote)).toBeLessThan(payloadSize(desktop) / 2);
  });

  it('an undelivered run costs nothing at all', () => {
    expect(payloadSize(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: false })))
      .toBe('[]'.length);
  });
});

describe('advertisedUiTools', () => {
  it('is stable under caller reordering', () => {
    expect(advertisedUiTools(['todo', 'ask_user'])).toEqual(advertisedUiTools(['ask_user', 'todo']));
  });

  it('deduplicates a repeated name', () => {
    expect(advertisedUiTools(['todo', 'todo'])).toHaveLength(1);
  });

  it('exposes every tool with a name, a description and a schema', () => {
    for (const tool of advertisedUiTools([...UI_TOOL_NAMES])) {
      expect(tool.name).toMatch(/^devia_/);
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.inputSchema['type']).toBe('object');
    }
  });
});
