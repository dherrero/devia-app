import type { DvChatAvatarSpeakFrames } from '@devia/ui';

/** 256px-wide copies of the Devia frames, sized for the avatar (not the full-res art). */
const AVATAR_IMG = 'assets/images/avatar';

export const AVATAR_OPEN = `${AVATAR_IMG}/Devia.PNG`;
export const AVATAR_BLINK = `${AVATAR_IMG}/Devia_blink.png`;

/** Mouth poses (open + closed-eye twin) cycled while the agent streams text. */
export const AVATAR_SPEAK_FRAMES: DvChatAvatarSpeakFrames = {
  consonants: { open: `${AVATAR_IMG}/Devia_consonantes.png`, blink: `${AVATAR_IMG}/Devia_consonantes_blink.png` },
  a: { open: `${AVATAR_IMG}/Devia_vocal_A.png`, blink: `${AVATAR_IMG}/Devia_vocal_A_blink.png` },
  ei: { open: `${AVATAR_IMG}/Devia_vocal_E-i.png`, blink: `${AVATAR_IMG}/Devia_vocal_E-i_blink.png` },
  ou: { open: `${AVATAR_IMG}/Devia_vocal_O-U.png`, blink: `${AVATAR_IMG}/Devia_vocal_O-U_blink.png` },
};
