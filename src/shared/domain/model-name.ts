/**
 * Claude's CLI stamps `<synthetic>` as the model of messages it makes up itself
 * (login error, interruption notice…). It is not a model: no footer chip, no
 * per-model statistics (T-671).
 */
export const SYNTHETIC_MODEL = '<synthetic>';

/** A model name worth showing or counting (non-empty and not the CLI's pseudo-model). */
export function isRealModel(model: string | undefined | null): model is string {
  return typeof model === 'string' && model !== '' && model !== SYNTHETIC_MODEL;
}
