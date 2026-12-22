export interface Score {
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
}

/** Same normalisation as the S-98 battery: `\` → `/`, no leading `./`. */
function norm(s: string): string {
  return s.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
}

/** Set-based precision/recall/F1 (S-98 / T-900 rules). */
export function score(expected: readonly string[], actual: readonly string[]): Score {
  const exp = new Set(expected.map(norm));
  const act = new Set(actual.map(norm));
  let tp = 0;
  for (const a of act) if (exp.has(a)) tp++;
  const fp = act.size - tp;
  const fn = exp.size - tp;
  if (exp.size === 0 && act.size === 0) return { tp, fp, fn, precision: 1, recall: 1, f1: 1 };
  const precision = act.size === 0 ? 0 : tp / act.size;
  const recall = exp.size === 0 ? 0 : tp / exp.size;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { tp, fp, fn, precision, recall, f1 };
}
