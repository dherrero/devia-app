import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';

/** The renderer build ships the JSON files; `ng serve` (dev:live) leaves only the sources. */
export function createLanguageFileLoader(appPath: string): (lang: string) => Record<string, unknown> | undefined {
  const dirs = [
    path.join(appPath, 'dist', 'renderer', 'browser', 'assets', 'i18n'),
    path.join(appPath, 'src', 'renderer', 'assets', 'i18n'),
  ];
  return (lang) => {
    const file = dirs.map((dir) => path.join(dir, `${lang}.json`)).find((candidate) => existsSync(candidate));
    return file ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : undefined;
  };
}
