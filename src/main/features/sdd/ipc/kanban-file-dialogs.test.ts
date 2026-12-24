import { describe, expect, it, vi } from 'vitest';

const shown = vi.hoisted(() => [] as string[]);
vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: {
    showSaveDialog: async (opts: { title: string }) => {
      shown.push(opts.title);
      return { canceled: true };
    },
    showOpenDialog: async (opts: { title: string }) => {
      shown.push(opts.title);
      return { canceled: true, filePaths: [] };
    },
  },
}));

import { createKanbanFileDialogs } from './kanban-file-dialogs';

describe('createKanbanFileDialogs', () => {
  it('titles the export and import dialogs with the translator (S-107)', async () => {
    const dialogs = createKanbanFileDialogs((key) => key);
    expect(await dialogs.saveFile({ defaultName: 'k.json' })).toBeNull();
    expect(await dialogs.openFile()).toBeNull();
    expect(shown).toEqual(['native.dialog.exportKanban', 'native.dialog.importKanban']);
  });
});
