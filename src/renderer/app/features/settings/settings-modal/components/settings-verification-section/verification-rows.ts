import type {
  ProjectVerification,
  VerificationCommand,
  VerificationMode,
} from '../../../../../../../shared/domain/verification';

export interface VerificationRow {
  id: string;
  label: string;
  command: string;
  /** One argument per line, so an argument may contain spaces. */
  argsText: string;
}

export function rowsFromConfig(cfg: ProjectVerification | null): { mode: VerificationMode; rows: VerificationRow[] } {
  if (!cfg) return { mode: 'warn', rows: [] };
  return {
    mode: cfg.mode,
    rows: cfg.commands.map((c) => ({ id: c.id, label: c.label, command: c.command, argsText: c.args.join('\n') })),
  };
}

function slug(label: string): string {
  return label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function configFromRows(
  mode: VerificationMode,
  rows: VerificationRow[],
): { value: ProjectVerification | null; error?: 'command_required' } {
  const used = new Set<string>();
  const commands: VerificationCommand[] = [];
  for (const row of rows) {
    const args = row.argsText.split('\n').map((a) => a.trim()).filter((a) => a.length > 0);
    const command = row.command.trim();
    const label = row.label.trim();
    if (command === '' && label === '' && args.length === 0) continue;
    if (command === '') return { value: null, error: 'command_required' };
    const base = row.id.trim() || slug(label) || 'command';
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    commands.push({ id, label: label || id, command, args });
  }
  return { value: commands.length === 0 ? null : { mode, commands } };
}
