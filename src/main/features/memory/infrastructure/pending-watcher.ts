import * as fs from 'node:fs';
import * as path from 'node:path';

export interface PendingChange {
  scope: 'project' | 'personal';
}

const GLOBAL_FILE = 'memory-pending-global.json';
const PROJECT_FILE = 'memory-pending.json';

/**
 * Tells main when a pending file changed, including writes by the MCP server
 * (another process) that no in-process event would reveal (S-73). It polls the
 * few known files by size and mtime: deterministic, no recursive watcher, and a
 * failure just means no event.
 */
export class PendingWatcher {
  private readonly seen = new Map<string, string>();
  private primed = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly deviaDir: () => string,
    private readonly onChange: (change: PendingChange) => void,
  ) {}

  start(intervalMs = 2000): void {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  tick(): void {
    try {
      const base = this.deviaDir();
      const files: Array<{ file: string; scope: PendingChange['scope'] }> = [{ file: path.join(base, GLOBAL_FILE), scope: 'personal' }];
      try {
        for (const key of fs.readdirSync(path.join(base, 'projects'))) {
          files.push({ file: path.join(base, 'projects', key, PROJECT_FILE), scope: 'project' });
        }
      } catch { /* no projects yet */ }
      const now = new Set<string>();
      for (const { file, scope } of files) {
        now.add(file);
        let sig = 'none';
        try {
          const st = fs.statSync(file);
          sig = `${st.size}:${st.mtimeMs}`;
        } catch { /* absent */ }
        const before = this.seen.get(file);
        this.seen.set(file, sig);
        if (this.primed && before !== undefined && before !== sig) this.emit({ scope });
        // A file that appears after the baseline is a change; one absent at the baseline is "none".
        else if (this.primed && before === undefined && sig !== 'none') this.emit({ scope });
      }
      for (const file of [...this.seen.keys()]) if (!now.has(file)) this.seen.delete(file);
      this.primed = true;
    } catch { /* a failed look is not an event */ }
  }

  private emit(change: PendingChange): void {
    try {
      this.onChange(change);
    } catch { /* a listener never breaks the watcher */ }
  }
}
