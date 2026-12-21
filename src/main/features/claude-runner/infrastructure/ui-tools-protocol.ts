import type { RunMode } from '../../../../shared/domain/run-capabilities';
import type { UiToolName } from '../../../../shared/domain/ui-tools';
import { ASK_USER_MANDATE_TAG } from '../../../../shared/domain/ask-user-mandate';
import { missingUiCapabilities } from '../../../../shared/domain/ui-tools-policy';

/**
 * The two halves of teaching an agent how to reach the user (S-25 F1.2).
 *
 * `buildUiToolsHint` announces what this run HAS; `buildUiFallbackHint` covers
 * what it lacks. They are exact complements on purpose: announcing a tool the
 * run never got, or staying silent about a missing capability, both end the
 * same way — the model invents an answer or goes quiet.
 */

/**
 * S-46: the rule is not a suggestion. It is written to be unmistakable (XML tag,
 * capitals, bold) and it carries its own revocation, so a Claude session that
 * moves to Telegram does not keep obeying it from an older turn. The block only
 * exists for DESKTOP runs that were delivered `ask_user`; a Telegram run gets
 * `REMOTE_ASK_USER_LINE` instead (S-76).
 */
const ASK_USER_MANDATE = [
  `<${ASK_USER_MANDATE_TAG} priority="mandatory" enforcement="strict">`,
  '**THIS RULE IS MANDATORY AND NOT OPTIONAL. IT OVERRIDES ANY SKILL, HABIT OR INSTRUCTION THAT SAYS TO ASK IN PLAIN TEXT.**',
  '- **YOU MUST CALL `devia_ask_user` FOR EVERY QUESTION YOU HAVE FOR THE USER**: choices, approvals, yes/no, "shall I proceed?", "which approach?", "do you want X?" — AND ALSO OPEN-ENDED QUESTIONS. For an open-ended one, propose 2 to 4 likely answers as options: the card always has a "write your own answer" button.',
  '- **NEVER END A TURN WITH A QUESTION, A LIST OF OPTIONS OR "A OR B?" WRITTEN AS PLAIN TEXT. THAT IS A VIOLATION.**',
  '- **SELF-CHECK BEFORE EVERY REPLY: IF YOUR MESSAGE ENDS IN "?" OR OFFERS OPTIONS, STOP AND CALL `devia_ask_user` INSTEAD.** Pass everything you need in ONE call (`questions`, each with `options`, and `multiSelect` when several answers are valid). It blocks until the user picks, so wait for the answer instead of assuming one.',
  '- **NEVER ASK THE USER TO APPROVE SOMETHING THEY HAVE NOT SEEN.** BEFORE asking "do you approve this design/plan/change?", the full content must already be readable: write it in your reply, or put it in the question\'s `context` field (markdown). A bare "approve this?" card is a violation.',
  '- **THIS RULE APPLIES ONLY WHILE THIS RUN OFFERS `devia_ask_user` AND THE USER IS ON THE DEVIA DESKTOP APP. IF A LATER DEVIA BLOCK SAYS THE CHANNEL IS TELEGRAM OR THE TOOL IS NOT AVAILABLE, THIS RULE IS VOID.**',
  `</${ASK_USER_MANDATE_TAG}>`,
].join('\n');

/**
 * S-76: what a TELEGRAM run is told about `devia_ask_user`. Deliberately NOT the
 * mandate above: that block is a desktop rule (S-46) and must never appear in a
 * chat run, so it carries none of its tags and none of the machinery keyed on
 * them. Here the tool is an option, not an order.
 */
const REMOTE_ASK_USER_LINE =
  'In this Telegram chat `devia_ask_user` reaches the user as buttons under your message: use it for a choice between options (2 to 4 options, a short question; anything the user must read goes in your reply, not in the buttons). `devia_confirm` works the same way for destructive actions. If a reasonable default exists, you may still take it and state the assumption.';

/**
 * One line per tool: WHEN to reach for it, not how. The JSON schema already
 * describes the how, and repeating it here pays for the same tokens twice in
 * the cached prompt prefix.
 */
const TOOL_LINES: Record<UiToolName, string> = {
  ask_user: ASK_USER_MANDATE,
  todo: 'Use `devia_todo` to publish and keep updating your step list on any task with several steps, sending the COMPLETE list each time. It returns immediately and never asks anything.',
  plan_approve:
    'When your plan is ready and saved on the kanban, call `devia_plan_approve` instead of starting to edit files, listing its `steps` (reference the kanban ids), and wait: the user either keeps planning with a comment you must act on (update the board, then call it again), or accepts it — asking before each action, or without asking.',
  request_review:
    'After a non-trivial change, call `devia_request_review` so the user can review your diff line by line; their comments come back as the tool result.',
  confirm:
    'Before a destructive or irreversible action (mass deletion, force push, dropping data), call `devia_confirm` and wait for the answer.',
  pick: 'When the user has to choose files or directories, call `devia_pick` instead of listing candidates in text and asking which one.',
  notify:
    'Use `devia_notify` when a long piece of work finishes or needs attention, so the user hears about it even without the window in front of them.',
  skill:
    'Call `devia_skill` with `op: "list"` to see the skills and sub-agents Devia manages for this project, then `op: "load"` for the one you need — a sub-agent loads as a role to take on when a task matches it.',
  send_file:
    'When the user asks for a file (screenshot, report, export) or a result is too long for the chat (one file beats ten messages), call `devia_send_file` with its path relative to your working directory. It is delivered after your reply, so do not also paste its content. Max 50 MB; secrets and credentials (.env, keys…) are refused.',
  spawn_agent:
    'To have another agent implement or review a kanban task, call `devia_spawn_agent` with its `role` and `taskId` and wait: the worker reports back with a STATUS that you handle like any subagent report. It starts with no memory of this chat, so the task itself must say everything.',
  review_dual:
    'When the work is at the sensitive tier of the Devia Method (or the project asks for dual review on everything), COMMIT it and call `devia_review_dual` with the `taskId`: two different agents review your commits independently. `approved` means both approved; `concerns` lists what they raised (fix it or rule on each); `incomplete` means it was NOT reviewed (for example there are not two usable agents): never approve it yourself, ask the user.',
  assign_agents:
    'When your plan has tasks to implement and to review and Devia offers it, call `devia_assign_agents` ONCE before `devia_plan_approve`, listing the roles the plan uses: the user picks which agent runs each, and the choice is saved for the project. Tag each task with its role in its body.',
  routines:
    'To schedule recurring work for this project, call `devia_routines` (`list` first). Routines run on their own, unattended and in yolo mode, so create one only when the user asked for recurring work; you can only change the ones you created.',
  wait: 'To wait for something slow (CI, a given hour) call `devia_wait`, never `sleep` in Bash: Devia kills a process that prints nothing for 5 minutes.',
};

/**
 * Fallback text, per capability the run does NOT have. Only decision-carrying
 * tools appear here — see `missingUiCapabilities`.
 */
const FALLBACK_LINES: Partial<Record<UiToolName, string>> = {
  ask_user:
    '- **No multiple-choice tool.** Do not call `devia_ask_user`, `AskUserQuestion`, or any equivalent option picker: they are not loaded and the call is lost. Write the question as plain text, list the options inline (e.g. as a numbered list), and **end your turn**.',
  plan_approve:
    '- **No plan-approval card.** Present your plan as plain text and wait for an explicit go-ahead before writing anything.',
  request_review:
    '- **No diff-review card.** Summarise what you changed, per file, and ask for comments in plain text.',
  confirm:
    '- **No confirmation card.** State the destructive action plainly and wait for an explicit "yes" before performing it.',
};

/**
 * S-32: the run can reach the user's chat (`canSendFiles`) but `devia_send_file`
 * did not reach the agent (no MCP target, enterprise MCP, preference off). The
 * outbox is the channel that needs no tool — except in plan mode, where the
 * agent cannot write the copy. The path is the literal relative `outbox/` so
 * the prompt stays byte-stable across worktrees (cache prefix).
 */
const SEND_FILE_FALLBACK_LINE =
  '- **No file-send tool.** To send a file to the user, copy it into `outbox/` in your working directory; Devia sends everything there after your reply, so do not also paste its content. Max 50 MB; secrets and credentials (.env, keys…) are refused.';
const SEND_FILE_PLAN_LINE =
  '- **No file sending in this run.** You cannot send files in plan mode: give the file\'s path in your reply instead.';
const SEND_FILE_HEADER = '## Sending files to the user';

const FALLBACK_HEADER = '## Reaching the user — no interactive UI in this run';
/** `devia_ask_user` IS available: only some cards are missing, so do not say there is no UI. */
const PARTIAL_FALLBACK_HEADER = '## Not available in this run';

const FALLBACK_FOOTER = [
  '- The session is multi-turn and **persistent**: the user answers in their next message, in this same session, with the full context intact. You do not need to re-explain anything or start over.',
  '- If a reasonable default exists, take it, say explicitly which assumption you made, and carry on rather than stopping to ask.',
].join('\n');

/** Announcement of the tools this run actually got. Null when it got none. */
export function buildUiToolsHint(
  advertised: readonly UiToolName[],
  opts: { remote?: boolean } = {},
): string | null {
  // The mandate is a block of its own (S-46); the other tools stay one paragraph.
  // A chat run never gets the mandate (S-46 rule 3): it gets the remote line instead.
  const lines = advertised.filter((name) => name !== 'ask_user').map((name) => TOOL_LINES[name]).filter(Boolean);
  const askBlock = opts.remote === true ? REMOTE_ASK_USER_LINE : ASK_USER_MANDATE;
  const parts = [
    ...(advertised.includes('ask_user') ? [askBlock] : []),
    ...(lines.length > 0 ? [lines.join(' ')] : []),
  ];
  return parts.length > 0 ? parts.join('\n\n') : null;
}

/** What the fallback needs to know beyond the delivered set. */
export interface UiFallbackContext {
  /**
   * The run talks through a connected chat that accepts files (S-32). Absent
   * or false → no file paragraph at all, so a run without a relay composes
   * exactly the prompt it did before.
   */
  canSendFiles?: boolean;
  mode?: RunMode;
}

function sendFileFallbackLine(advertised: readonly UiToolName[], ctx: UiFallbackContext): string | null {
  if (ctx.canSendFiles !== true || advertised.includes('send_file')) return null;
  return ctx.mode === 'plan' ? SEND_FILE_PLAN_LINE : SEND_FILE_FALLBACK_LINE;
}

/**
 * Plain-text protocol for the capabilities this run lacks. Null when nothing is
 * missing — an agent with every tool must not be handed a paragraph about
 * tools it can call.
 */
export function buildUiFallbackHint(
  advertised: readonly UiToolName[],
  ctx: UiFallbackContext = {},
): string | null {
  const missing = missingUiCapabilities(advertised);
  const lines = missing.map((name) => FALLBACK_LINES[name]).filter((l): l is string => Boolean(l));
  const fileLine = sendFileFallbackLine(advertised, ctx);
  if (lines.length === 0) {
    // Only the file channel is missing: the "no interactive UI" header and the
    // multi-turn footer would be false here.
    return fileLine ? [SEND_FILE_HEADER, '', fileLine].join('\n') : null;
  }
  const body = [...lines, ...(fileLine ? [fileLine] : [])];
  // S-43: the "no interactive UI" header and the multi-turn footer assume the
  // plain-text protocol is the ONLY way to reach the user. With `ask_user` in
  // the run that is false, and agents obeyed it by asking approvals as text.
  if (advertised.includes('ask_user')) return [PARTIAL_FALLBACK_HEADER, '', ...body].join('\n');
  return [FALLBACK_HEADER, '', ...body, FALLBACK_FOOTER].join('\n');
}
