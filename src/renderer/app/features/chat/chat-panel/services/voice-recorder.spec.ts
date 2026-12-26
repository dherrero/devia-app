import { describe, it, expect, vi, afterEach } from 'vitest';
import { VoiceRecorder } from './voice-recorder';

describe('VoiceRecorder', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('aborted at the permission prompt, releases the mic and never delivers audio', async () => {
    const stop = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) } });
    const recorder = new VoiceRecorder();
    const delivered = vi.fn();

    void recorder.start().then(delivered);
    recorder.abort();
    await new Promise((r) => setTimeout(r, 0));

    expect(stop).toHaveBeenCalled();
    expect(delivered).not.toHaveBeenCalled();
  });
});
