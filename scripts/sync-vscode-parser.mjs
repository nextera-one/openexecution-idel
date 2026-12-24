/**
 * Keep the parser bundled in the IDEL Language VS Code extension identical to
 * the built @openexecution/structure. Run after `pnpm build`.
 *
 *   node scripts/sync-vscode-parser.mjs           copy the current build
 *   node scripts/sync-vscode-parser.mjs --check   fail when the copy is stale
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const built = fileURLToPath(new URL('../packages/structure/dist/index.js', import.meta.url));
const bundled = fileURLToPath(new URL('../packages/vscode-idel-language/lib/structure.mjs', import.meta.url));

const parser = (await readFile(built, 'utf8')).replace(/\r\n/g, '\n').replace(/^\/\/# sourceMappingURL=.*\n?/m, '');
const imports = [...parser.matchAll(/^(?:import|export)\b.*\bfrom\s+["'](.+?)["']/gm)].map((match) => match[1]);
if (imports.some((specifier) => specifier !== 'node:crypto')) {
  throw new Error(`the parser must stay self-contained to be bundled, but imports ${imports.join(', ')}`);
}

if (process.argv.includes('--check')) {
  const current = (await readFile(bundled, 'utf8')).replace(/\r\n/g, '\n');
  if (current !== parser) {
    console.error('The VS Code extension bundles an outdated parser. Run: pnpm build && pnpm sync:vscode');
    process.exit(1);
  }
  console.log('vscode: bundled parser matches @openexecution/structure');
} else {
  await writeFile(bundled, parser);
  console.log('vscode: bundled parser updated');
}
