import { AGENT_INSTRUCTIONS_MAX_CHARS, type AgentInstructionsFile } from './agent-instructions';

/** S-116: the run that splits an oversized instructions file into `docs/`. */
export function buildOptimizeInstructionsPrompt(file: AgentInstructionsFile, language: string): string {
  return [
    `The agent instructions of this project are too large: \`${file}\` at the repository root fills the context from the first turn. Split them.`,
    '',
    '1. Read `AGENTS.md`, `CLAUDE.md` and the existing `docs/` folder completely before changing anything.',
    '2. Move the topic-specific content into Markdown files under `docs/`, grouped by topic. Do not summarize, rewrite or drop any rule: move it verbatim.',
    '3. Keep in `AGENTS.md` only the project-wide rules that every task needs, plus an index of the `docs/` files: path, one-line description and when to read it.',
    '4. Make `CLAUDE.md`, if it exists, only point to `AGENTS.md`. First move anything it says that `AGENTS.md` does not.',
    '5. Merge with the files already in `docs/`. Never overwrite or delete their content.',
    `6. \`AGENTS.md\` must end well under ${AGENT_INSTRUCTIONS_MAX_CHARS.toLocaleString('en-US')} characters.`,
    '7. Check that every link in the index resolves and that no section of the original was lost.',
    '',
    'Do not commit and do not touch any other file. Finish with a short summary of what moved where, so it can be reviewed.',
    `Reply to the user in the language with ISO code "${language}". The files keep the language they are written in.`,
  ].join('\n');
}
