/**
 * Name of Devia's data folder under the user's home. A `--dev` build gets its
 * own, so it never shares state, worktrees or routines with the installed app.
 */
export function deviaDirName(argv: readonly string[] = process.argv): string {
  return argv.includes('--dev') ? '.devia-app-dev' : '.devia-app';
}
