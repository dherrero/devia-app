import { describe, expect, it } from 'vitest';

import { UI_TOOL_NAMES, type UiToolName } from '../../../../shared/domain/ui-tools';
import { hasAskUserMandate } from '../../../../shared/domain/ask-user-mandate';
import { buildUiFallbackHint, buildUiToolsHint } from './ui-tools-protocol';

describe('buildUiToolsHint', () => {
  it('announces nothing when the run got nothing', () => {
    expect(buildUiToolsHint([])).toBeNull();
  });

  it('announces exactly the tools the run got, and no others', () => {
    const hint = buildUiToolsHint(['ask_user', 'todo']) as string;
    expect(hint).toContain('devia_ask_user');
    expect(hint).toContain('devia_todo');
    expect(hint).not.toContain('devia_confirm');
    expect(hint).not.toContain('devia_plan_approve');
  });

  it('covers every tool name, so a new one cannot ship unannounced', () => {
    for (const name of UI_TOOL_NAMES) {
      expect(buildUiToolsHint([name])).toContain(`devia_${name}`);
    }
  });

  it('ask_user is announced as a mandatory XML block', () => {
    const hint = buildUiToolsHint(['ask_user']) as string;
    expect(hint).toContain('<devia-ask-user-protocol priority="mandatory"');
    expect(hint).toContain('</devia-ask-user-protocol>');
    expect(hint).toContain('YOU MUST CALL `devia_ask_user`');
    expect(hint).toContain('NEVER END A TURN WITH A QUESTION');
    expect(hint).toContain('SELF-CHECK');
    expect(hint).toContain('VOID');
  });

  it('no longer lets the agent ask open-ended questions as plain text', () => {
    const hint = buildUiToolsHint([...UI_TOOL_NAMES]) as string;
    expect(hint).not.toMatch(/open-ended clarifications, just ask inline/i);
  });

  it('forbids approvals of unseen content and points to the context field (S-64)', () => {
    const hint = buildUiToolsHint([...UI_TOOL_NAMES]) as string;
    expect(hint).toContain('NEVER ASK THE USER TO APPROVE SOMETHING THEY HAVE NOT SEEN');
    expect(hint).toContain('`context`');
  });

  it('has no mandate block without ask_user', () => {
    expect(buildUiToolsHint(['todo', 'confirm']) as string).not.toContain('devia-ask-user-protocol');
  });

  it('never mentions the retired Claude built-in', () => {
    expect(buildUiToolsHint([...UI_TOOL_NAMES])).not.toContain('AskUserQuestion');
  });
});

describe('buildUiFallbackHint', () => {
  const ALL_DECISION_TOOLS: UiToolName[] = [
    'ask_user',
    'plan_approve',
    'request_review',
    'confirm',
  ];

  it('says nothing when every decision-carrying tool is present', () => {
    expect(buildUiFallbackHint(ALL_DECISION_TOOLS)).toBeNull();
    expect(buildUiFallbackHint([...UI_TOOL_NAMES])).toBeNull();
  });

  it('covers every missing capability and only those', () => {
    const hint = buildUiFallbackHint(['ask_user']) as string;
    expect(hint).not.toContain('multiple-choice tool');
    expect(hint).toContain('plan-approval card');
    expect(hint).toContain('diff-review card');
    expect(hint).toContain('confirmation card');
  });

  it('does not lecture about the convenience tools', () => {
    const hint = buildUiFallbackHint(ALL_DECISION_TOOLS.slice(0, 1)) as string;
    expect(hint).not.toContain('devia_todo');
    expect(hint).not.toContain('devia_notify');
    expect(hint).not.toContain('devia_pick');
    expect(hint).not.toContain('devia_skill');
  });

  it('always closes with the multi-turn rule, so the agent knows to end its turn', () => {
    const hint = buildUiFallbackHint([]) as string;
    expect(hint).toContain('end your turn');
    expect(hint).toContain('persistent');
  });

  it('is the exact complement of the announcement', () => {
    // Announcing a tool and telling the agent it is missing at the same time is
    // the one failure mode this pair exists to prevent.
    for (const name of ALL_DECISION_TOOLS) {
      const announced = buildUiToolsHint([name]) as string;
      const fallback = buildUiFallbackHint([name]) ?? '';
      expect(announced).toContain(`devia_${name}`);
      expect(fallback).not.toContain(`devia_${name}`);
    }
  });
});

describe('ask_user availability (S-43)', () => {
  const PLAN_RUN: UiToolName[] = ['ask_user', 'todo', 'plan_approve', 'skill', 'send_file'];

  it('does not claim there is no interactive UI when ask_user is available', () => {
    const hint = buildUiFallbackHint(PLAN_RUN) as string;
    expect(hint).toContain('No confirmation card');
    expect(hint).toContain('No diff-review card');
    expect(hint).not.toContain('no interactive UI');
    expect(hint).not.toContain('persistent');
  });

  it('keeps the header and the multiple-choice line when ask_user is missing', () => {
    const hint = buildUiFallbackHint(['todo', 'plan_approve']) as string;
    expect(hint).toContain('no interactive UI');
    expect(hint).toContain('No multiple-choice tool');
    expect(hint).toContain('persistent');
  });

  it('tells the agent to use ask_user for every question, not only choices', () => {
    const hint = buildUiToolsHint(['ask_user']) as string;
    expect(hint).toContain('EVERY QUESTION');
    expect(hint).toContain('AND ALSO OPEN-ENDED QUESTIONS');
  });
});

describe('send_file (S-32 T-368)', () => {
  const REMOTE_APPLY: UiToolName[] = ['todo', 'notify', 'skill'];

  it('announces the tool, never the outbox', () => {
    const hint = buildUiToolsHint(['send_file']) as string;
    expect(hint).toContain('devia_send_file');
    expect(hint).toContain('50 MB');
    expect(hint).not.toContain('outbox');
    expect(buildUiFallbackHint([...REMOTE_APPLY, 'send_file'], { canSendFiles: true, mode: 'apply' }) ?? '')
      .not.toContain('outbox');
  });

  it('points at the outbox when the run can send files but did not get the tool', () => {
    const hint = buildUiFallbackHint(REMOTE_APPLY, { canSendFiles: true, mode: 'apply' }) as string;
    expect(hint).toContain('`outbox/`');
    expect(hint).not.toContain('devia_send_file');
    // Still inside the regular fallback, before the multi-turn footer.
    expect(hint.indexOf('outbox/')).toBeLessThan(hint.indexOf('persistent'));
  });

  it('stands alone when the file channel is the only thing missing', () => {
    const all: UiToolName[] = ['ask_user', 'plan_approve', 'request_review', 'confirm'];
    const hint = buildUiFallbackHint(all, { canSendFiles: true, mode: 'apply' }) as string;
    expect(hint).toContain('`outbox/`');
    expect(hint).not.toContain('no interactive UI');
    expect(hint).not.toContain('persistent');
  });

  it('does not promise the outbox in plan mode, where nothing can be copied', () => {
    const hint = buildUiFallbackHint(['ask_user', 'plan_approve'], { canSendFiles: true, mode: 'plan' }) as string;
    expect(hint).not.toContain('outbox');
    expect(hint).toContain('cannot send files');
  });

  it('says nothing about files without a relay — byte-identical to the pre-S-32 output', () => {
    for (const set of [[], REMOTE_APPLY, ['ask_user', 'plan_approve', 'request_review', 'confirm']] as UiToolName[][]) {
      for (const mode of ['plan', 'apply', 'apply-yolo'] as const) {
        expect(buildUiFallbackHint(set, { canSendFiles: false, mode })).toBe(buildUiFallbackHint(set));
      }
    }
    expect(buildUiFallbackHint(['ask_user', 'plan_approve', 'request_review', 'confirm'], { mode: 'apply' })).toBeNull();
  });
});

describe('review_dual hint (S-69)', () => {
  it('is announced only when the tool is offered', () => {
    expect(buildUiToolsHint(['todo']) as string).not.toContain('devia_review_dual');
    expect(buildUiToolsHint(['todo', 'review_dual']) as string).toContain('devia_review_dual');
  });

  it('tells the agent to commit first, to treat incomplete as NOT reviewed and never to approve it itself', () => {
    const hint = buildUiToolsHint(['review_dual']) as string;
    expect(hint).toMatch(/COMMIT/);
    expect(hint).toMatch(/incomplete/);
    expect(hint).toMatch(/NOT reviewed/);
    expect(hint).toMatch(/never approve it yourself/i);
  });
});

describe('buildUiToolsHint — a Telegram run (S-76)', () => {
  it('never carries the desktop mandate block or any of its tags', () => {
    const hint = buildUiToolsHint(['ask_user', 'confirm'], { remote: true }) as string;
    expect(hint).not.toContain('devia-ask-user-protocol');
    expect(hint).not.toMatch(/MANDATORY|VIOLATION/);
    expect(hasAskUserMandate(hint)).toBe(false);
  });

  it('announces ask_user as buttons, as an option and not as an order', () => {
    const hint = buildUiToolsHint(['ask_user'], { remote: true }) as string;
    expect(hint).toContain('devia_ask_user');
    expect(hint).toMatch(/buttons/);
    expect(hint).toMatch(/Telegram/);
  });

  it('leaves a desktop run byte-identical', () => {
    expect(buildUiToolsHint(['ask_user', 'todo'], { remote: false })).toBe(buildUiToolsHint(['ask_user', 'todo']));
    expect(hasAskUserMandate(buildUiToolsHint(['ask_user'], { remote: false }) as string)).toBe(true);
  });

  it('says nothing about ask_user when the run was not given it', () => {
    expect(buildUiToolsHint(['todo'], { remote: true }) as string).not.toContain('devia_ask_user');
  });
});

describe('devia_wait in the prompt (S-59)', () => {
  it('tells the agent to wait with the tool, never with `sleep` in Bash', () => {
    const hint = buildUiToolsHint(['wait']) as string;
    expect(hint).toContain('devia_wait');
    expect(hint).toContain('sleep');
    expect(hint).toContain('Bash');
  });

  it('is announced in a remote run too, where it is one of the few tools left', () => {
    expect(buildUiToolsHint(['todo', 'notify', 'skill', 'wait'], { remote: true })).toContain('devia_wait');
  });

  it('is not a decision tool: it adds nothing to the plain-text fallback', () => {
    expect(buildUiFallbackHint(['ask_user', 'plan_approve', 'request_review', 'confirm'])).toBeNull();
  });
});
