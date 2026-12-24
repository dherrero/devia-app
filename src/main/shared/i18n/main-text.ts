import type { Translate } from '../../../shared/domain/language';

/**
 * The translator for messages raised deep in use cases (errors, warnings) that
 * later reach the screen or the chat. A module-level binding, set once by the
 * composition root, so those call sites need no extra dependency.
 */
let active: Translate = (key) => key;

export function setMainTranslate(translate: Translate): void {
  active = translate;
}

export const mainText: Translate = (key, params) => active(key, params);
