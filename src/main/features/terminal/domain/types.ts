export interface PtySize {
  cols: number;
  rows: number;
}

export interface PtyStartResult {
  pid: number;
  cwd: string;
  shell: string;
  /** True when an existing PTY for the project was returned instead of spawning a fresh one. */
  reused: boolean;
  /** With `reused`: the shell's recent output. */
  scrollback?: string;
}

export interface PtyExitInfo {
  code: number;
  signal: number;
}
