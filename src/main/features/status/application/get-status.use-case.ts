import type {
  GitInspector,
  ProjectRegistry,
} from '../../../shared/ports';
import type { StatusInfo } from '../../../../shared/domain/status';

export class GetStatusUseCase {
  constructor(private readonly deps: {
    registry: ProjectRegistry;
    git: GitInspector;
    /** True when `name` is a real project folder in the workspace. Records of deleted
     *  projects and of closed split panes (a synthetic key) are not projects (T-696). */
    exists?: (name: string) => boolean;
  }) {}

  execute(): StatusInfo {
    const projects = [];
    const exists = this.deps.exists ?? (() => true);
    let runningCount = 0;
    for (const record of this.deps.registry.values()) {
      // A split pane's live run is not a listed project, but it is still a running agent.
      if (record.isRunning) runningCount++;
      if (!exists(record.name)) continue;
      projects.push({
        name: record.name,
        isRunning: record.isRunning,
        newSession: record.newSession,
        git: this.deps.git.info(record.name),
      });
    }
    return {
      runningCount,
      projects,
    };
  }
}
