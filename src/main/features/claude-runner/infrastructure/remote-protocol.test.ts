import { describe, expect, it } from 'vitest';

import {
  buildRemoteProtocolHint,
  REMOTE_PROTOCOL,
  REMOTE_PROTOCOL_WITH_BUTTONS,
  REMOTE_SEND_FILE_LINE,
} from './remote-protocol';

describe('buildRemoteProtocolHint', () => {
  it('is null for a non-remote run, whatever the file capability', () => {
    expect(buildRemoteProtocolHint(false)).toBeNull();
    expect(buildRemoteProtocolHint(false, true)).toBeNull();
  });

  it('is the unchanged pack when the run cannot send files', () => {
    expect(buildRemoteProtocolHint(true)).toBe(REMOTE_PROTOCOL);
    expect(buildRemoteProtocolHint(true, false)).toBe(REMOTE_PROTOCOL);
  });

  it('adds the send-as-file bullet, without mechanics, only when files can be sent', () => {
    const hint = buildRemoteProtocolHint(true, true) as string;
    expect(hint).toBe(`${REMOTE_PROTOCOL}\n${REMOTE_SEND_FILE_LINE}`);
    expect(REMOTE_SEND_FILE_LINE).not.toMatch(/outbox|devia_send_file/);
  });

  it('S-76: with buttons it stops saying the user cannot click, and says what they do see', () => {
    const hint = buildRemoteProtocolHint(true, false, true) as string;
    expect(hint).toBe(REMOTE_PROTOCOL_WITH_BUTTONS);
    expect(hint).not.toMatch(/cannot see or click/);
    expect(hint).toContain('`devia_ask_user`');
    expect(hint).toMatch(/diffs, plan-approval cards or file pickers/);
  });

  it('S-76: the buttons variant composes with the file line like the plain one', () => {
    expect(buildRemoteProtocolHint(true, true, true)).toBe(`${REMOTE_PROTOCOL_WITH_BUTTONS}\n${REMOTE_SEND_FILE_LINE}`);
  });

  it('S-76: a desktop run never gets either, whatever the flags', () => {
    expect(buildRemoteProtocolHint(false, true, true)).toBeNull();
  });
});
