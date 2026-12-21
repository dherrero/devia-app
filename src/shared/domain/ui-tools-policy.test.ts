import { describe, expect, it } from 'vitest';

import { missingUiCapabilities, resolveAdvertisedUiTools, wiredUiTools } from './ui-tools-policy';

const base = { mode: 'apply', isRemote: false, delivered: true } as const;

describe('resolveAdvertisedUiTools — spawn_agent (S-56)', () => {
  const on = { mode: 'apply', isRemote: false, delivered: true, canSpawnAgents: true } as const;

  it('is opt-in: absent unless the run can spawn agents', () => {
    expect(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true })).not.toContain('spawn_agent');
    expect(resolveAdvertisedUiTools({ ...on, canSpawnAgents: false })).not.toContain('spawn_agent');
  });

  it('is offered in apply and apply-yolo, never in plan', () => {
    expect(resolveAdvertisedUiTools(on)).toContain('spawn_agent');
    expect(resolveAdvertisedUiTools({ ...on, mode: 'apply-yolo' })).toContain('spawn_agent');
    expect(resolveAdvertisedUiTools({ ...on, mode: 'plan' })).not.toContain('spawn_agent');
  });

  it('survives on a remote run: it needs no click', () => {
    expect(resolveAdvertisedUiTools({ ...on, isRemote: true })).toContain('spawn_agent');
  });

  it('is never offered to a worker (depth 1)', () => {
    expect(resolveAdvertisedUiTools({ ...on, isWorker: true })).not.toContain('spawn_agent');
  });

  it('does not change the rest of the set', () => {
    const without = resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true });
    expect(resolveAdvertisedUiTools(on).filter((n) => n !== 'spawn_agent')).toEqual(without);
  });
});

describe('resolveAdvertisedUiTools — review_dual (S-69)', () => {
  const on = { mode: 'apply', isRemote: false, delivered: true, canDualReview: true } as const;

  it('is opt-in: absent unless the run can dual-review', () => {
    expect(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true })).not.toContain('review_dual');
    expect(resolveAdvertisedUiTools({ ...on, canDualReview: false })).not.toContain('review_dual');
  });

  it('is offered in apply and apply-yolo, never in plan', () => {
    expect(resolveAdvertisedUiTools(on)).toContain('review_dual');
    expect(resolveAdvertisedUiTools({ ...on, mode: 'apply-yolo' })).toContain('review_dual');
    expect(resolveAdvertisedUiTools({ ...on, mode: 'plan' })).not.toContain('review_dual');
  });

  it('survives on a remote run (it needs no click) and is never offered to a worker', () => {
    expect(resolveAdvertisedUiTools({ ...on, isRemote: true })).toContain('review_dual');
    expect(resolveAdvertisedUiTools({ ...on, isWorker: true })).not.toContain('review_dual');
  });

  it('does not change the rest of the set', () => {
    const without = resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true });
    expect(resolveAdvertisedUiTools(on).filter((n) => n !== 'review_dual')).toEqual(without);
  });

  it('can be switched off by the user preference like any tool', () => {
    expect(resolveAdvertisedUiTools({ ...on, preferences: { review_dual: false } })).not.toContain('review_dual');
  });
});

describe('resolveAdvertisedUiTools — assign_agents (S-56 T9)', () => {
  const on = { mode: 'plan', isRemote: false, delivered: true, canAssignAgents: true } as const;

  it('is opt-in: absent unless the run can assign agents', () => {
    expect(resolveAdvertisedUiTools({ mode: 'plan', isRemote: false, delivered: true })).not.toContain('assign_agents');
  });

  it('is offered in plan mode only', () => {
    expect(resolveAdvertisedUiTools(on)).toContain('assign_agents');
    expect(resolveAdvertisedUiTools({ ...on, mode: 'apply' })).not.toContain('assign_agents');
    expect(resolveAdvertisedUiTools({ ...on, mode: 'apply-yolo' })).not.toContain('assign_agents');
  });

  it('is never offered to a worker', () => {
    expect(resolveAdvertisedUiTools({ ...on, isWorker: true })).not.toContain('assign_agents');
  });

  it('survives on a remote run: the relay asks it as text (S-56 T12)', () => {
    expect(resolveAdvertisedUiTools({ ...on, isRemote: true })).toContain('assign_agents');
    // …but the interactive tools stay withheld there.
    expect(resolveAdvertisedUiTools({ ...on, isRemote: true })).not.toContain('ask_user');
  });

  it('does not change the rest of the plan set', () => {
    const plain = resolveAdvertisedUiTools({ mode: 'plan', isRemote: false, delivered: true });
    expect(resolveAdvertisedUiTools(on).filter((n) => n !== 'assign_agents')).toEqual(plain);
  });
});

describe('resolveAdvertisedUiTools — remote cards as buttons (S-76)', () => {
  const remote = { mode: 'apply', isRemote: true, delivered: true } as const;

  it('is opt-in: a remote run without button support keeps the old set', () => {
    expect(resolveAdvertisedUiTools(remote)).not.toContain('ask_user');
    expect(resolveAdvertisedUiTools(remote)).not.toContain('confirm');
  });

  it('offers ask_user and confirm once the relay can draw buttons', () => {
    const tools = resolveAdvertisedUiTools({ ...remote, canRemoteCards: true });
    expect(tools).toContain('ask_user');
    expect(tools).toContain('confirm');
  });

  it('offers plan_approve in plan mode only (S-83)', () => {
    expect(resolveAdvertisedUiTools({ ...remote, mode: 'plan', canRemoteCards: true })).toContain('plan_approve');
    expect(resolveAdvertisedUiTools({ ...remote, mode: 'plan' })).not.toContain('plan_approve');
    expect(resolveAdvertisedUiTools({ ...remote, mode: 'apply', canRemoteCards: true })).not.toContain('plan_approve');
  });

  it('still withholds the cards a tap cannot answer: diff review and file picks', () => {
    for (const mode of ['plan', 'apply', 'apply-yolo'] as const) {
      const tools = resolveAdvertisedUiTools({ ...remote, mode, canRemoteCards: true });
      expect(tools).not.toContain('request_review');
      expect(tools).not.toContain('pick');
    }
  });

  it('does not offer confirm in plan mode, and can be narrowed by the user preference', () => {
    expect(resolveAdvertisedUiTools({ ...remote, mode: 'plan', canRemoteCards: true })).toEqual(['ask_user', 'todo', 'plan_approve', 'skill', 'wait']);
    expect(
      resolveAdvertisedUiTools({ ...remote, canRemoteCards: true, preferences: { ask_user: false } }),
    ).not.toContain('ask_user');
  });

  it('never widens a desktop run', () => {
    expect(resolveAdvertisedUiTools({ ...base, canRemoteCards: true })).toEqual(resolveAdvertisedUiTools(base));
  });

  it('never offers them to a worker', () => {
    expect(resolveAdvertisedUiTools({ ...remote, canRemoteCards: true, isWorker: true })).toEqual(['todo', 'skill']);
  });
});

describe('resolveAdvertisedUiTools — cross-agent workers (S-56)', () => {
  const worker = { mode: 'apply', isRemote: false, delivered: true, isWorker: true } as const;

  it('offers a worker only the non-interactive tools', () => {
    expect(resolveAdvertisedUiTools({ ...worker, hasSkills: true })).toEqual(['todo', 'skill']);
  });

  it('never offers ask_user, confirm, pick, review, notify or send_file to a worker', () => {
    const out = resolveAdvertisedUiTools({ ...worker, mode: 'apply-yolo', hasSkills: true, canSendFiles: true, canNotify: true });
    for (const name of ['ask_user', 'confirm', 'pick', 'request_review', 'notify', 'send_file', 'plan_approve'] as const) {
      expect(out).not.toContain(name);
    }
  });

  it('drops skill too when there is nothing to serve', () => {
    expect(resolveAdvertisedUiTools({ ...worker, hasSkills: false })).toEqual(['todo']);
  });

  it('leaves a normal run untouched', () => {
    expect(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true })).toContain('ask_user');
  });
});

describe('resolveAdvertisedUiTools', () => {
  it('offers the planning set in plan mode', () => {
    expect(resolveAdvertisedUiTools({ ...base, mode: 'plan' })).toEqual([
      'ask_user',
      'todo',
      'plan_approve',
      'skill',
      'wait',
    ]);
  });

  it('offers the execution set in apply and apply-yolo', () => {
    const apply = resolveAdvertisedUiTools(base);
    expect(apply).toEqual(['ask_user', 'todo', 'request_review', 'confirm', 'pick', 'notify', 'skill', 'wait']);
    expect(resolveAdvertisedUiTools({ ...base, mode: 'apply-yolo' })).toEqual(apply);
  });

  it('never offers plan_approve outside plan, nor confirm inside it', () => {
    expect(resolveAdvertisedUiTools(base)).not.toContain('plan_approve');
    expect(resolveAdvertisedUiTools({ ...base, mode: 'plan' })).not.toContain('confirm');
  });

  it('a remote (Telegram) run never gets ask_user, in any mode', () => {
    for (const mode of ['plan', 'apply', 'apply-yolo'] as const) {
      expect(resolveAdvertisedUiTools({ ...base, mode, isRemote: true })).not.toContain('ask_user');
    }
  });

  it('withholds every interactive tool on a remote run', () => {
    expect(resolveAdvertisedUiTools({ ...base, isRemote: true })).toEqual([
      'todo',
      'notify',
      'skill',
      'wait',
    ]);
    expect(resolveAdvertisedUiTools({ ...base, mode: 'plan', isRemote: true })).toEqual([
      'todo',
      'skill',
      'wait',
    ]);
  });

  it('offers nothing when the server cannot be delivered', () => {
    expect(resolveAdvertisedUiTools({ ...base, delivered: false })).toEqual([]);
  });

  it('lets a preference narrow the policy but never widen it', () => {
    expect(resolveAdvertisedUiTools({ ...base, preferences: { confirm: false } })).not.toContain(
      'confirm',
    );
    expect(
      resolveAdvertisedUiTools({ ...base, mode: 'plan', preferences: { confirm: true } }),
    ).not.toContain('confirm');
  });

  it('drops capability-gated tools', () => {
    const out = resolveAdvertisedUiTools({ ...base, hasSkills: false, canNotify: false });
    expect(out).not.toContain('skill');
    expect(out).not.toContain('notify');
  });

  it('returns the canonical order regardless of anything else', () => {
    const out = resolveAdvertisedUiTools(base);
    expect([...out].sort()).not.toEqual(out); // canonical order is not alphabetical
    expect(out[0]).toBe('ask_user');
  });
});

describe('wiredUiTools', () => {
  it('narrows an advertised set to what this build can draw', () => {
    expect(wiredUiTools(['ask_user', 'confirm', 'todo'], ['todo'])).toEqual(['todo']);
  });

  it('offers plan_approve in plan mode now that its card exists', () => {
    const planned = resolveAdvertisedUiTools({ ...base, mode: 'plan' });
    expect(wiredUiTools(planned)).toContain('plan_approve');
  });

  it('never leaks plan_approve into apply, card or no card', () => {
    expect(wiredUiTools(resolveAdvertisedUiTools(base))).not.toContain('plan_approve');
  });

  it('drops a tool whose card has not landed yet', () => {
    // The guard that matters: a BLOCKING tool with no card would hang the run
    // until the kill timeout. Every tool has a card today, so the mechanism is
    // asserted against an explicit list rather than whichever one is pending.
    const advertised = resolveAdvertisedUiTools(base);
    expect(advertised).toContain('confirm');
    expect(wiredUiTools(advertised, ['ask_user', 'todo'])).toEqual(['ask_user', 'todo']);
  });

  it('every tool in the policy has a card — nothing can hang a run today', () => {
    for (const mode of ['plan', 'apply', 'apply-yolo'] as const) {
      const advertised = resolveAdvertisedUiTools({ ...base, mode });
      expect(wiredUiTools(advertised)).toEqual(advertised);
    }
  });
});

describe('remote (Telegram) degradation — S-25 F3.1', () => {
  it('offers exactly the three tools that need no click', () => {
    // A remote user cannot click a card. These three need no interaction, and
    // `notify` is MORE useful there than on the desktop: the chat is the only
    // channel they have.
    expect(resolveAdvertisedUiTools({ ...base, isRemote: true })).toEqual([
      'todo',
      'notify',
      'skill',
      'wait',
    ]);
  });

  it('withholds every tool that carries a decision', () => {
    const remote = resolveAdvertisedUiTools({ ...base, isRemote: true });
    for (const withheld of ['ask_user', 'plan_approve', 'request_review', 'confirm', 'pick']) {
      expect(remote).not.toContain(withheld);
    }
  });

  it('teaches the plain-text equivalent for every capability it withheld', () => {
    const remote = resolveAdvertisedUiTools({ ...base, isRemote: true });

    expect(missingUiCapabilities(remote)).toEqual([
      'ask_user',
      'plan_approve',
      'request_review',
      'confirm',
    ]);
  });

  it('costs far less prompt prefix than a desktop run', () => {
    // The reason this is a hard filter and not a UI tweak: a remote turn then
    // carries three tool schemas in its cached prefix instead of seven.
    const remote = resolveAdvertisedUiTools({ ...base, isRemote: true });
    const desktop = resolveAdvertisedUiTools(base);

    expect(remote.length).toBeLessThan(desktop.length * 0.6);
  });

  it('still narrows by mode — plan has no notify to offer', () => {
    expect(resolveAdvertisedUiTools({ ...base, mode: 'plan', isRemote: true })).toEqual([
      'todo',
      'skill',
      'wait',
    ]);
  });
});

describe('send_file — S-32', () => {
  it('is off unless the run can send files, so a desktop run is unchanged', () => {
    for (const mode of ['plan', 'apply', 'apply-yolo'] as const) {
      expect(resolveAdvertisedUiTools({ ...base, mode })).not.toContain('send_file');
      expect(resolveAdvertisedUiTools({ ...base, mode, canSendFiles: false })).not.toContain(
        'send_file',
      );
    }
  });

  // Decision (S-32 review, M4): kept in plan mode. Sending a file that already
  // exists is read-only, and it is the main remote use case; the schema cost is
  // capped separately in `ui-tools-budget.test.ts` (planWithSendFile).
  it('is offered in every mode when a chat relay can receive files', () => {
    expect(resolveAdvertisedUiTools({ ...base, mode: 'plan', canSendFiles: true })).toEqual([
      'ask_user',
      'todo',
      'plan_approve',
      'skill',
      'send_file',
      'wait',
    ]);
    expect(resolveAdvertisedUiTools({ ...base, canSendFiles: true })).toContain('send_file');
    expect(resolveAdvertisedUiTools({ ...base, mode: 'apply-yolo', canSendFiles: true })).toContain(
      'send_file',
    );
  });

  it('survives the remote filter: five tools with a relay, four without', () => {
    expect(resolveAdvertisedUiTools({ ...base, isRemote: true, canSendFiles: true })).toEqual([
      'todo',
      'notify',
      'skill',
      'send_file',
      'wait',
    ]);
    expect(resolveAdvertisedUiTools({ ...base, isRemote: true })).toEqual(['todo', 'notify', 'skill', 'wait']);
  });

  it('is withdrawn by the user preference like any other tool', () => {
    expect(
      resolveAdvertisedUiTools({
        ...base,
        isRemote: true,
        canSendFiles: true,
        preferences: { send_file: false },
      }),
    ).not.toContain('send_file');
  });

  it('needs no card and no plain-text fallback', () => {
    const advertised = resolveAdvertisedUiTools({ ...base, canSendFiles: true });
    expect(wiredUiTools(advertised)).toContain('send_file');
    expect(missingUiCapabilities([])).not.toContain('send_file');
  });
});

describe('missingUiCapabilities', () => {
  it('lists only the decision-carrying tools that are absent', () => {
    expect(missingUiCapabilities([])).toEqual([
      'ask_user',
      'plan_approve',
      'request_review',
      'confirm',
    ]);
  });

  it('ignores the convenience tools', () => {
    expect(missingUiCapabilities(['ask_user', 'plan_approve', 'request_review', 'confirm'])).toEqual(
      [],
    );
  });
});

describe('resolveAdvertisedUiTools — routines (S-96)', () => {
  const on = { mode: 'apply' as const, isRemote: false, delivered: true, canManageRoutines: true };

  it('is opt-in: absent or false means off', () => {
    expect(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true })).not.toContain('routines');
    expect(resolveAdvertisedUiTools({ ...on, canManageRoutines: false })).not.toContain('routines');
  });

  it('is offered in apply and apply-yolo, never in plan', () => {
    expect(resolveAdvertisedUiTools(on)).toContain('routines');
    expect(resolveAdvertisedUiTools({ ...on, mode: 'apply-yolo' })).toContain('routines');
    expect(resolveAdvertisedUiTools({ ...on, mode: 'plan' })).not.toContain('routines');
  });

  it('is withheld from remote runs and workers', () => {
    expect(resolveAdvertisedUiTools({ ...on, isRemote: true })).not.toContain('routines');
    expect(resolveAdvertisedUiTools({ ...on, isWorker: true })).not.toContain('routines');
  });

  it('does not change the rest of the set', () => {
    const plain = resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true });
    expect(resolveAdvertisedUiTools(on).filter((n) => n !== 'routines')).toEqual(plain);
  });

  it('a user preference can switch it off', () => {
    expect(resolveAdvertisedUiTools({ ...on, preferences: { routines: false } })).not.toContain('routines');
  });
});

describe('resolveAdvertisedUiTools — wait (S-59)', () => {
  it('is offered in plan, apply and apply-yolo with no capability flag', () => {
    for (const mode of ['plan', 'apply', 'apply-yolo'] as const) {
      expect(resolveAdvertisedUiTools({ mode, isRemote: false, delivered: true })).toContain('wait');
    }
  });

  it('is offered on a remote run: nobody has to click for it', () => {
    expect(resolveAdvertisedUiTools({ mode: 'apply', isRemote: true, delivered: true })).toContain('wait');
    expect(resolveAdvertisedUiTools({ mode: 'plan', isRemote: true, delivered: true })).toContain('wait');
  });

  it('is withheld from cross-agent workers', () => {
    expect(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true, isWorker: true })).not.toContain('wait');
  });

  it('a user preference can switch it off, and it is wired in this build', () => {
    expect(resolveAdvertisedUiTools({ mode: 'apply', isRemote: false, delivered: true, preferences: { wait: false } })).not.toContain('wait');
    expect(wiredUiTools(['wait'])).toEqual(['wait']);
  });

  it('is not an interactive tool: it needs no fallback text when absent', () => {
    expect(missingUiCapabilities(['wait'])).not.toContain('wait');
  });
});
