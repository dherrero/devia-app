/**
 * Single source of truth for the Telegram bot's command surface.
 *
 * Both `/help` (the in-chat help text) and the native Telegram menu (the
 * suggestion list that appears when the user taps `/`, registered via
 * `setMyCommands` on bot startup) are derived from `REMOTE_COMMANDS`, so the
 * two surfaces cannot drift apart: changing this list updates both.
 *
 * Telegram constraints (Bot API `setMyCommands`):
 *   - `command`: 1-32 chars, lowercase letters / digits / underscores only,
 *                no leading slash.
 *   - `description`: 1-256 chars, plain text (Markdown is shown literally in
 *                the menu, so we keep these plain).
 */

import type { Translate } from '../../../../shared/domain/language';
import type { BotCommand } from '../infrastructure/telegram-client';

export interface RemoteCommandSpec {
  /** Bare command name without the leading slash, e.g. `'projects'`. Never translated. */
  readonly command: string;
  /** Argument hint: literal syntax, or the `telegram.arg.*` key of a translatable one.
   *  Rendered in `/help` wrapped in backticks; prepended to the menu description. */
  readonly args?: string;
  readonly argsKey?: string;
}

export const REMOTE_COMMANDS: readonly RemoteCommandSpec[] = [
  { command: 'projects' },
  { command: 'use', argsKey: 'telegram.arg.path' },
  { command: 'status' },
  { command: 'stop', argsKey: 'telegram.arg.project' },
  { command: 'clean', argsKey: 'telegram.arg.project' },
  { command: 'sync' },
  { command: 'mode', args: 'plan|apply|yolo' },
  { command: 'agent' },
  { command: 'subagents' },
  { command: 'killsub', args: '<id|all>' },
  { command: 'exec', argsKey: 'telegram.arg.command' },
  { command: 'help' },
];

const argsOf = (c: RemoteCommandSpec, t: Translate): string | undefined => (c.argsKey ? t(c.argsKey) : c.args);

/** Multi-line Markdown reply for `/help` and `/start`. */
export function buildHelpText(t: Translate): string {
  const lines: string[] = [
    t('telegram.help.title'),
    '',
    t('telegram.help.intro'),
    t('telegram.help.mirror'),
    '',
    t('telegram.help.commands'),
  ];
  for (const c of REMOTE_COMMANDS) {
    const args = argsOf(c, t);
    const head = args ? `/${c.command} \`${args}\`` : `/${c.command}`;
    lines.push(`${head} — ${t(`telegram.cmd.${c.command}`)}`);
  }
  return lines.join('\n');
}

/** Payload for `TelegramClient.setMyCommands` — same content as the help, for the native menu. */
export function buildBotCommands(t: Translate): readonly BotCommand[] {
  return REMOTE_COMMANDS.map<BotCommand>((c) => {
    const args = argsOf(c, t);
    const description = t(`telegram.cmd.${c.command}`);
    return { command: c.command, description: args ? `${args} — ${description}` : description };
  });
}
