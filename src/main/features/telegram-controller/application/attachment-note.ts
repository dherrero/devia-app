/**
 * Labels for Telegram attachments (E-DSK-14). The files are downloaded and
 * saved locally, and the note appended to the caption is the same one the
 * desktop composer produces (`buildAttachmentInstruction`).
 */

import type { Translate } from '../../../../shared/domain/language';

export { buildAttachmentInstruction, type AttachedFile } from '../../../../shared/domain/attachment';

export type RemoteMediaKind = 'photo' | 'document' | 'video' | 'audio' | 'voice';

/** Human-readable label for a media kind. */
export function attachmentLabel(kind: RemoteMediaKind, t: Translate, mime?: string): string {
  switch (kind) {
    case 'photo': return t('telegram.attachment.photo');
    case 'video': return t('telegram.attachment.video');
    case 'audio':
    case 'voice': return t('telegram.attachment.audio');
    default:      return t(mime?.includes('pdf') ? 'telegram.attachment.pdf' : 'telegram.attachment.document');
  }
}
