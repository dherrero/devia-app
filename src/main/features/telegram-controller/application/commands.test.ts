import { describe, it, expect } from 'vitest';
import { SUPPORTED_LANGUAGES } from '../../../../shared/domain/language';
import { testTranslator } from '../../../shared/i18n/testing';
import { REMOTE_COMMANDS, buildBotCommands, buildHelpText } from './commands';

const { t } = testTranslator();
const HELP_TEXT = buildHelpText(t);
const BOT_COMMANDS = buildBotCommands(t);
const description = (command: string): string => t(`telegram.cmd.${command}`);
const args = (c: (typeof REMOTE_COMMANDS)[number]): string | undefined => (c.argsKey ? t(c.argsKey) : c.args);

// Telegram setMyCommands rules: command must be 1-32 chars, lowercase letters
// + digits + underscores; description 1-256 chars. Source: Bot API docs.
const COMMAND_RE = /^[a-z][a-z0-9_]{0,31}$/;

describe('REMOTE_COMMANDS — canonical list', () => {
  it('uses Telegram-valid command names (lowercase, ≤32, no slash)', () => {
    for (const c of REMOTE_COMMANDS) {
      expect(c.command, `command "${c.command}"`).toMatch(COMMAND_RE);
      expect(c.command.startsWith('/')).toBe(false);
    }
  });

  it('has unique command names', () => {
    const seen = new Set<string>();
    for (const c of REMOTE_COMMANDS) {
      expect(seen.has(c.command), `duplicate "${c.command}"`).toBe(false);
      seen.add(c.command);
    }
  });

  it.each(SUPPORTED_LANGUAGES.map((l) => l.code))('keeps every %s description within Telegram\'s 256-char limit', (lang) => {
    for (const entry of buildBotCommands(testTranslator(lang).t)) {
      expect(entry.description.length, `/${entry.command}`).toBeGreaterThan(0);
      expect(entry.description.length).toBeLessThanOrEqual(256);
    }
  });

  it('translates descriptions but never the command names', () => {
    const english = testTranslator('en').t;
    expect(buildBotCommands(english).map((c) => c.command)).toEqual(BOT_COMMANDS.map((c) => c.command));
    expect(buildHelpText(english)).toContain('remote control');
  });
});

describe('HELP_TEXT — /help reply', () => {
  it('includes the intro header and the Comandos section', () => {
    expect(HELP_TEXT).toContain('control remoto');
    expect(HELP_TEXT).toContain('*Comandos*');
  });

  it('lists every canonical command with its description', () => {
    for (const c of REMOTE_COMMANDS) {
      expect(HELP_TEXT, `/${c.command}`).toContain(`/${c.command}`);
      expect(HELP_TEXT, `description of /${c.command}`).toContain(description(c.command));
    }
  });

  it('wraps argument hints in backticks for Markdown rendering', () => {
    const withArgs = REMOTE_COMMANDS.filter((c) => args(c));
    expect(withArgs.length).toBeGreaterThan(0);
    for (const c of withArgs) {
      expect(HELP_TEXT, `\`${args(c)}\` for /${c.command}`).toContain(`\`${args(c)}\``);
    }
  });
});

describe('BOT_COMMANDS — Telegram menu payload', () => {
  it('mirrors REMOTE_COMMANDS one-to-one and in the same order', () => {
    expect(BOT_COMMANDS).toHaveLength(REMOTE_COMMANDS.length);
    BOT_COMMANDS.forEach((b, i) => {
      expect(b.command).toBe(REMOTE_COMMANDS[i]?.command);
    });
  });

  it('never includes leading slashes in command names', () => {
    for (const b of BOT_COMMANDS) {
      expect(b.command.startsWith('/')).toBe(false);
    }
  });

  it('keeps every description within Telegram\'s 256-char limit', () => {
    for (const b of BOT_COMMANDS) {
      expect(b.description.length).toBeGreaterThan(0);
      expect(b.description.length).toBeLessThanOrEqual(256);
    }
  });

  it('prepends the argument hint to the description when the command takes args', () => {
    for (const c of REMOTE_COMMANDS) {
      const entry = BOT_COMMANDS.find((b) => b.command === c.command);
      expect(entry, `entry for /${c.command}`).toBeDefined();
      if (args(c)) {
        expect(entry?.description.startsWith(`${args(c)} — `)).toBe(true);
      } else {
        expect(entry?.description).toBe(description(c.command));
      }
    }
  });
});
