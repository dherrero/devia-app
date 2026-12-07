import type { Feature, FeatureContext } from '../../shared/feature';
import type { ConfigRepository } from '../../shared/ports';

import { FsFileEditor } from './infrastructure/fs-file-editor';
import { registerFileEditorIpc } from './ipc/file-editor.ipc';
import type { FileEditor } from './domain/ports';

export type { FileEditor } from './domain/ports';
export { FsFileEditor } from './infrastructure/fs-file-editor';

export interface FileEditorDeps {
  config: ConfigRepository;
}

export interface BuiltFileEditorFeature {
  feature: Feature;
  exports: { editor: FileEditor };
}

export function buildFileEditorFeature(deps: FileEditorDeps): BuiltFileEditorFeature {
  const editor = new FsFileEditor(deps.config);

  const feature: Feature = {
    id: 'file-editor',
    register(ctx: FeatureContext) {
      registerFileEditorIpc(ctx, { editor });
    },
  };

  return { feature, exports: { editor } };
}
