import * as path from 'node:path';
import type { ConfigRepository, ProjectRegistry, StateStore } from '../../../shared/ports';
import type { DeviaConfig, DeviaConfigView } from '../../../../shared/domain/config';
import { mainText } from '../../../shared/i18n/main-text';

export class SetConfigUseCase {
  constructor(
    private readonly config: ConfigRepository,
    private readonly workspace?: {
      projects: ProjectRegistry;
      state: StateStore;
      releaseProject?: (relPath: string) => void;
    },
  ) {}

  execute(partial: Partial<DeviaConfig>): DeviaConfigView {
    const from = this.config.get().workspaceRoot;
    const to = partial?.workspaceRoot;
    // Projects are named relative to the workspace: state must not cross into another one.
    const moving = !!from && !!to && path.resolve(from) !== path.resolve(to);
    if (moving && this.workspace) {
      if (this.workspace.projects.runningCount() > 0) throw new Error(mainText('main.workspace.busyWorkspace'));
      this.workspace.releaseProject?.('');
    }
    this.config.set(partial ?? {});
    if (moving) this.workspace?.state.switchWorkspace?.(from, to);
    return {
      ...this.config.get(),
      configPath: this.config.configPath(),
      hasWorkspace: this.config.hasWorkspace(),
    };
  }
}
