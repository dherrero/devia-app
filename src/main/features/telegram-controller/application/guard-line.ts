import type { GuardAction } from '../../../../shared/domain/guards';
import type { Translate } from '../../../../shared/domain/language';

const MAX_DESCRIPTION = 160;

/** One line of plain text: whatever a project rule file wrote must not become Telegram markup. */
function plain(text: string, max: number): string {
  const noControl = Array.from(text, (c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c)).join('');
  return noControl.replace(/[_*[\]`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * The one line the chat gets when a guard matches a tool call (S-71). The
 * event carries ids and the rule's own description, never the command or the
 * path, so nothing of the call can reach the chat.
 */
export function guardLine(event: { action: GuardAction; ruleId: string; tool: string; description: string }, t: Translate): string {
  const rule = plain(event.ruleId, 60);
  const tool = plain(event.tool, 40);
  const what = plain(event.description, MAX_DESCRIPTION);
  const detail = what === '' ? '' : `: ${what}`;
  return t(event.action === 'stop' ? 'telegram.guard.stop' : 'telegram.guard.warn', { rule, tool, detail });
}

/** Said once per run and rule when the same guard keeps matching. */
export function guardRepeatLine(ruleId: string, t: Translate): string {
  return t('telegram.guard.repeat', { rule: plain(ruleId, 60) });
}
