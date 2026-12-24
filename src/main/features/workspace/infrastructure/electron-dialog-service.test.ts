import { describe, expect, it, vi } from 'vitest';

const shown = vi.hoisted(() => [] as string[]);
vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: async (_win: unknown, opts: { title: string }) => {
      shown.push(opts.title);
      return { canceled: true, filePaths: [] };
    },
  },
}));

import { ElectronDialogService } from './electron-dialog-service';

describe('ElectronDialogService', () => {
  it('titles its dialogs in the language in force when they open (S-107)', async () => {
    let prefix = 'a';
    const service = new ElectronDialogService(() => null, (key) => `${prefix}:${key}`);
    prefix = 'b';
    await service.pickFolder();
    await service.pickFile();
    await service.pickFile({ title: 'Own title' });
    expect(shown).toEqual(['b:native.dialog.pickFolder', 'b:native.dialog.pickFile', 'Own title']);
  });
});
