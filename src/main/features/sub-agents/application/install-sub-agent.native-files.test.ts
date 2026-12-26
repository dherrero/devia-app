import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { SubAgentReader } from '../infrastructure/sub-agent-reader';
import { SubAgentWriter } from '../infrastructure/sub-agent-writer';
import { parseSubAgentFile } from '../infrastructure/frontmatter';
import { AutoImportSubAgentsUseCase } from './auto-import.use-case';
import { InstallSubAgentUseCase } from './install-sub-agent.use-case';

const HAND_WRITTEN = `---
name: reviewer
description: |
  Reviews changes.
  Carefully.
tools:
  - Read
  - Grep
color: red
hooks:
  Stop:
    - command: done
maxTurns: 7
---
Original body
`;

describe('sub-agents with hand-written native files (S-108 Z2-15)', () => {
  let project: string;
  let install: InstallSubAgentUseCase;
  const claude = () => path.join(project, '.claude', 'agents', 'reviewer.md');
  const cursor = () => path.join(project, '.cursor', 'agents', 'reviewer.md');
  const toggle = (agents: Array<'claude' | 'cursor-agent'>) =>
    install.execute(project, { name: 'reviewer', description: '', tools: [], agents, body: '' });

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-sub-'));
    fs.mkdirSync(path.dirname(claude()), { recursive: true });
    fs.writeFileSync(claude(), HAND_WRITTEN);
    const reader = new SubAgentReader();
    new AutoImportSubAgentsUseCase(reader).execute(project);
    install = new InstallSubAgentUseCase(reader, new SubAgentWriter());
  });
  afterEach(() => fs.rmSync(project, { recursive: true, force: true }));

  it('reads block descriptions and block tool lists', () => {
    const [view] = new SubAgentReader().list(project);
    expect(view).toMatchObject({ description: 'Reviews changes.\nCarefully.', tools: ['Read', 'Grep'] });
  });

  it('adding an agent leaves the hand-written file alone and copies what it says now', () => {
    const edited = HAND_WRITTEN.replace('Original body', 'Edited by hand');
    fs.writeFileSync(claude(), edited);

    expect(toggle(['claude', 'cursor-agent']).ok).toBe(true);

    expect(fs.readFileSync(claude(), 'utf8')).toBe(edited);
    const copy = fs.readFileSync(cursor(), 'utf8');
    expect(copy).toContain('Edited by hand');
    expect(copy).toContain('color: red\nhooks:\n  Stop:\n    - command: done');
    expect(parseSubAgentFile(copy).frontmatter).toMatchObject({
      description: 'Reviews changes.\nCarefully.', tools: ['Read', 'Grep'], maxTurns: 7,
    });
  });

  it('keeps unknown keys through an agent being unticked and ticked again', () => {
    toggle(['claude', 'cursor-agent']);
    toggle(['cursor-agent']);
    toggle(['claude', 'cursor-agent']);
    expect(fs.readFileSync(claude(), 'utf8')).toContain('color: red');
  });

  it('writing new content from Devia updates the file and keeps its unknown keys', () => {
    install.execute(project, { name: 'reviewer', description: 'New', tools: ['Read'], agents: ['claude'], body: 'New body' });
    const written = fs.readFileSync(claude(), 'utf8');
    expect(written).toContain('New body');
    expect(written).toContain('color: red');
  });
});

describe('sub-agents with a hand-written opencode entry (S-108 Z2-15)', () => {
  it('adding an agent leaves the entry alone and copies its prompt', () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-sub-oc-'));
    try {
      const file = path.join(project, 'opencode.json');
      const original = JSON.stringify({ agent: { reviewer: { description: 'Mine', prompt: 'Imported prompt', mode: 'subagent' } } });
      fs.writeFileSync(file, original);
      const reader = new SubAgentReader();
      new AutoImportSubAgentsUseCase(reader).execute(project);
      const edited = original.replace('Imported prompt', 'Edited by hand');
      fs.writeFileSync(file, edited);

      new InstallSubAgentUseCase(reader, new SubAgentWriter()).execute(project, {
        name: 'reviewer', description: 'Mine', tools: [], agents: ['opencode', 'claude'], body: '',
      });

      expect(fs.readFileSync(file, 'utf8')).toBe(edited);
      expect(fs.readFileSync(path.join(project, '.claude', 'agents', 'reviewer.md'), 'utf8')).toContain('Edited by hand');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });
});
