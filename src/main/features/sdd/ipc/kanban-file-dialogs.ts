import { BrowserWindow, dialog } from 'electron';
import type { Translate } from '../../../shared/i18n/translator';
import type { FileDialogs } from './kanban-transfer';

/** Native save/open dialogs for kanban export and import (S-97). */
export function createKanbanFileDialogs(t: Translate): FileDialogs {
  return {
    async saveFile({ defaultName }) {
      const win = BrowserWindow.getFocusedWindow();
      const opts = {
        title: t('native.dialog.exportKanban'),
        defaultPath: defaultName,
        filters: [{ name: 'Devia kanban', extensions: ['json'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      return res.canceled || !res.filePath ? null : res.filePath;
    },
    async openFile() {
      const win = BrowserWindow.getFocusedWindow();
      const opts = {
        title: t('native.dialog.importKanban'),
        properties: ['openFile' as const],
        filters: [{ name: 'Devia kanban', extensions: ['json'] }],
      };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      return res.canceled || res.filePaths.length === 0 ? null : (res.filePaths[0] ?? null);
    },
  };
}
