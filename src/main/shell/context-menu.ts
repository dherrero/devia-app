import { Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron';
import type { Translate } from '../shared/i18n/translator';

const MAX_SUGGESTIONS = 5;
const FALLBACK_SPELLCHECK_LANGUAGES = ['es-ES', 'en-US'];

export type ContextMenuInput = Pick<
  ContextMenuParams,
  'isEditable' | 'selectionText' | 'misspelledWord' | 'dictionarySuggestions' | 'editFlags'
>;

export interface ContextMenuActions {
  replaceMisspelling(word: string): void;
  addToDictionary(word: string): void;
}

/**
 * Electron ships no default context menu, so without this the spellchecker
 * underlines words but right-click offers no way to fix them.
 */
export function buildContextMenuTemplate(
  params: ContextMenuInput,
  actions: ContextMenuActions,
  t: Translate,
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];

  if (params.misspelledWord) {
    const suggestions = params.dictionarySuggestions.slice(0, MAX_SUGGESTIONS);
    if (suggestions.length === 0) {
      items.push({ label: t('native.menu.noSuggestions'), enabled: false });
    }
    for (const suggestion of suggestions) {
      items.push({ label: suggestion, click: () => actions.replaceMisspelling(suggestion) });
    }
    const word = params.misspelledWord;
    items.push(
      { label: t('native.menu.addToDictionary'), click: () => actions.addToDictionary(word) },
      { type: 'separator' },
    );
  }

  if (params.isEditable) {
    items.push(
      { label: t('native.menu.cut'), role: 'cut', enabled: params.editFlags.canCut },
      { label: t('native.menu.copy'), role: 'copy', enabled: params.editFlags.canCopy },
      { label: t('native.menu.paste'), role: 'paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { label: t('native.menu.selectAll'), role: 'selectAll', enabled: params.editFlags.canSelectAll },
    );
  } else if (params.selectionText.trim()) {
    items.push({ label: t('native.menu.copy'), role: 'copy' });
  }

  while (items.at(-1)?.type === 'separator') items.pop();
  return items;
}

/**
 * Picks Hunspell dictionaries from the OS languages. Only meaningful on
 * Windows/Linux: macOS uses the native NSSpellChecker, which ignores this and
 * detects the language on its own.
 */
export function pickSpellCheckerLanguages(preferred: readonly string[], available: readonly string[]): string[] {
  const byLower = new Map(available.map((code) => [code.toLowerCase(), code]));
  const picked = new Set<string>();
  for (const lang of preferred) {
    const lower = lang.toLowerCase();
    const exact = byLower.get(lower);
    const base = lower.split('-')[0] ?? lower;
    const match = exact ?? byLower.get(base) ?? available.find((code) => code.toLowerCase().startsWith(`${base}-`));
    if (match) picked.add(match);
  }
  if (picked.size === 0) {
    for (const code of FALLBACK_SPELLCHECK_LANGUAGES) if (byLower.has(code.toLowerCase())) picked.add(code);
  }
  return [...picked];
}

export function installContextMenu(win: BrowserWindow, t: Translate): void {
  const contents = win.webContents;
  contents.on('context-menu', (_event, params) => {
    const template = buildContextMenuTemplate(params, {
      replaceMisspelling: (word) => contents.replaceMisspelling(word),
      addToDictionary: (word) => contents.session.addWordToSpellCheckerDictionary(word),
    }, t);
    if (template.length === 0) return;
    Menu.buildFromTemplate(template).popup({ window: win });
  });
}
