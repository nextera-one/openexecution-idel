#!/usr/bin/env node
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

const root = resolve(import.meta.dirname, "..");
const publicDir = resolve(root, "packages/web/public");
const pages = ["index.html", "terminal.html"];
const failures = [];

for (const page of pages) {
  const source = await readFile(resolve(publicDir, page), "utf8");
  const ids = [...source.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  if (duplicates.length) failures.push(`${page}: duplicate ids: ${duplicates.join(", ")}`);
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(source)) failures.push(`${page}: inline script violates CSP`);
  if (/\sstyle="/i.test(source)) failures.push(`${page}: inline style attribute violates CSP hygiene`);
  for (const match of source.matchAll(/<button\b([^>]*)>/gi)) {
    const attrs = match[1];
    if (!/\btype="button"/i.test(attrs) && !/\btype="submit"/i.test(attrs)) {
      failures.push(`${page}: button missing explicit type near ${match[0].slice(0, 90)}`);
    }
  }
}

const terminalSource = await readFile(resolve(publicDir, "terminal.html"), "utf8");
if (!/<input\b[^>]*\bid="ai-api-key"[^>]*\btype="password"/isu.test(terminalSource)) {
  failures.push("terminal.html: Ask AI API key control must be a password input");
}
if (!terminalSource.includes('id="ai-key-form"') || !terminalSource.includes('autocomplete="off"')) {
  failures.push("terminal.html: Ask AI API key form is missing secure autocomplete behavior");
}

const assets = (await readdir(publicDir, { recursive: true }))
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => name.endsWith(".js") && !name.startsWith("vendor/"));
for (const asset of assets) {
  const source = await readFile(resolve(publicDir, asset), "utf8");
  // Nothing bundles these files, so a wrong import only shows up in a browser.
  for (const [, names, from] of source.matchAll(/^import \{([^}]*)\} from "([^"]+)";/gm)) {
    const target = await readFile(resolve(publicDir, dirname(asset), from), "utf8").catch(() => undefined);
    if (target === undefined) {
      failures.push(`${asset}: imports a missing file ${from}`);
      continue;
    }
    for (const name of names.split(",").map((entry) => entry.trim().split(" as ")[0]).filter(Boolean)) {
      if (!new RegExp(`^export (?:async function|function|const|let|class) ${name.replace("$", "\\$")}(?![\\w$])`, "m").test(target)) {
        failures.push(`${asset}: ${from} does not export ${name}`);
      }
    }
  }
}
const syntax = await Promise.all(assets.map((asset) =>
  run(process.execPath, ["--check", resolve(publicDir, asset)]).then(() => "", (error) => `${asset}: ${error.stderr.trim()}`)));
failures.push(...syntax.filter(Boolean));

if (failures.length) {
  process.stderr.write(`web checks failed:\n- ${failures.join("\n- ")}\n`);
  process.exit(1);
}
process.stdout.write("web checks passed: syntax, imports, CSP hygiene, ids, and button types\n");
