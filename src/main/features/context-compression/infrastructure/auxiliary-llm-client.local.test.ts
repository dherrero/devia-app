import { describe, expect, it } from 'vitest';
import { AnthropicAuxiliaryLLMClient, selectAuxiliaryClient, UnavailableAuxiliaryLLMClient } from './auxiliary-llm-client';

describe('selectAuxiliaryClient — local model (S-117)', () => {
  const env = { ANTHROPIC_API_KEY: 'cloud-key' };

  it('offers no cloud summariser when the target model is local', () => {
    expect(selectAuxiliaryClient('claude', env, 'local/qwen/q3')).toBeInstanceOf(UnavailableAuxiliaryLLMClient);
  });

  it('keeps it for a cloud model', () => {
    expect(selectAuxiliaryClient('claude', env, 'claude-opus-4-5')).toBeInstanceOf(AnthropicAuxiliaryLLMClient);
    expect(selectAuxiliaryClient('claude', env)).toBeInstanceOf(AnthropicAuxiliaryLLMClient);
  });
});
