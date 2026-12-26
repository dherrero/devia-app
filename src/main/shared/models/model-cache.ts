import * as os from 'node:os';
import * as path from 'node:path';

/** The library caches models beside its own files, which a packaged app cannot write. */
export function writableModelCache(cacheDir: string, deviaDir = path.join(os.homedir(), '.devia-app')): string {
  return /app\.asar[/\\]/.test(cacheDir) ? path.join(deviaDir, 'models') : cacheDir;
}
