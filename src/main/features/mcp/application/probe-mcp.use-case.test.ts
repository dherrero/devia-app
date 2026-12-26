import { describe, it, expect } from 'vitest';
import { ProbeMcpUseCase } from './probe-mcp.use-case';
import type { McpServerConfig } from '../../../../shared/domain/mcp';

const server = (script: string): McpServerConfig =>
  ({ id: 's', name: 's', command: process.execPath, args: ['-e', script], enabled: true }) as McpServerConfig;

const ANSWER = `process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:1,result:{serverInfo:{version:'1'}}})+'\\n')`;

describe('ProbeMcpUseCase', () => {
  it('gives the server the PATH and HOME it needs to start', async () => {
    const result = await new ProbeMcpUseCase().execute(
      server(`if (!process.env.PATH || !process.env.HOME) process.exit(3); ${ANSWER}`),
    );
    expect(result).toMatchObject({ ok: true, version: '1' });
  });

  it('reads past a banner to the answer', async () => {
    const result = await new ProbeMcpUseCase().execute(
      server(`console.log('server starting'); console.log('{"level":"info"}'); ${ANSWER}; setTimeout(() => {}, 2000)`),
    );
    expect(result).toMatchObject({ ok: true });
  });
});
