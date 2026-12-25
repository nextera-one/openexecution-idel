// Puts the pages of the terminal into the CLI package: the Javelle ones, built now, and the classic ones.

import { cp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

import '../../web-javelle/scripts/build.mjs';

const packageRoot = resolve(import.meta.dirname, '..');
for (const [target, source] of [['web-javelle', '../web-javelle/dist'], ['web', '../web/public']]) {
  await rm(resolve(packageRoot, target), { recursive: true, force: true });
  await cp(resolve(packageRoot, source), resolve(packageRoot, target), { recursive: true });
}
