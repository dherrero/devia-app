import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it, expect } from 'vitest';
import { makeRunPlan } from '../../testing/make-run-plan';
import { NativeConfigMcpDelivery } from '../../shared/native-config-mcp';
import { resolveLegacyMcpDelivery } from './legacy-mcp';

describe('resolveLegacyMcpDelivery — removal list', () => {
  it('takes the listed Devia entries out of a pre-seeded config', () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-legacy-removal-'));
    try {
      const file = path.join(project, '.qwen', 'settings.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({
        mcpServers: { 'devia-memory': { command: 'node', __devia_managed: 'devia-memory' } },
      }));
      const nativeMcp = new NativeConfigMcpDelivery(undefined, () => project);
      const plan = makeRunPlan({ cwd: project, removeMcpIds: ['devia-memory'] });
      resolveLegacyMcpDelivery('qwen', 'Qwen', plan, { nativeMcp });
      expect(fs.readFileSync(file, 'utf8')).not.toContain('devia-memory');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });
});
