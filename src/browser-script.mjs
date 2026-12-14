import { copyFileSync, mkdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A workspace-relative path to one of the kit's browser-realm scripts, for `iwsdk browser run`. IWSDK refuses scripts
 * whose real path is outside the project. A normal install keeps the kit in the project's node_modules, which is
 * inside; a hoisted monorepo install or `npm link` is not, so a copy is staged under node_modules/.cache instead.
 */
export function browserScript(name, cwd = process.cwd()) {
  const source = fileURLToPath(new URL('./' + name, import.meta.url));
  const inside = relative(realpathSync(cwd), realpathSync(source));
  if (inside && !inside.startsWith('..') && !isAbsolute(inside)) return inside;
  const directory = join(cwd, 'node_modules', '.cache', 'iwsdk-agent-kit');
  mkdirSync(directory, { recursive: true });
  copyFileSync(source, join(directory, name));
  return relative(cwd, join(directory, name));
}
