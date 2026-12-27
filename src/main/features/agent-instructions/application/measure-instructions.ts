import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  AGENT_INSTRUCTIONS_FILES,
  AGENT_INSTRUCTIONS_MAX_CHARS,
  type AgentInstructionsHealth,
} from '../../../../shared/domain/agent-instructions';

/** Above this the file is not read: its byte size already says it is oversized. */
const MAX_READ_BYTES = 5 * 1024 * 1024;
const CHARS_PER_TOKEN = 4;

/** Characters of a root instructions file, or null when there is nothing to measure. */
function charsOf(root: string, name: string): number | null {
  try {
    // A link may leave the project (a cloned repo decides where it points).
    const file = fs.realpathSync(path.join(root, name));
    const rel = path.relative(root, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const stat = fs.statSync(file);
    if (!stat.isFile()) return null;
    return stat.size > MAX_READ_BYTES ? stat.size : fs.readFileSync(file, 'utf8').length;
  } catch {
    return null;
  }
}

/** The largest root instructions file over the limit, or null when none is. */
export function measureInstructions(projectAbs: string): AgentInstructionsHealth | null {
  let root: string;
  try {
    root = fs.realpathSync(projectAbs);
  } catch {
    return null;
  }
  let worst: AgentInstructionsHealth | null = null;
  for (const file of AGENT_INSTRUCTIONS_FILES) {
    const chars = charsOf(root, file);
    if (chars === null || chars <= AGENT_INSTRUCTIONS_MAX_CHARS || (worst && chars <= worst.chars)) continue;
    worst = { file, chars, approxTokens: Math.round(chars / CHARS_PER_TOKEN) };
  }
  return worst;
}
