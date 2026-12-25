// Builds the Javelle screens into dist/, a folder the IDEL server can serve.
//
// Needs Java 21 and nothing else: the pinned Javelle tool compiles the pages
// itself, so no Maven run and no package repository is involved. The work
// happens in .build/, so no generated file lands in the source tree.

import { execFile } from "node:child_process";
import { cp, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";

import { build as bundle } from "vite";

import { javelleTool } from "./tool.mjs";

const run = promisify(execFile);
const packageRoot = join(import.meta.dirname, "..");
const webPublic = join(packageRoot, "../web/public");
const stage = join(packageRoot, ".build", "stage");
const resources = join(stage, "src/main/resources");
const dist = join(packageRoot, "dist");
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java") : "java";

await checkJava();
const tool = await javelleTool();

await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
for (const entry of ["src/main", "javelle.config.json", "pom.xml"]) {
  await cp(join(packageRoot, entry), join(stage, entry), { recursive: true });
}
// The two versions share one stylesheet, so they cannot drift apart.
await cp(join(webPublic, "style.css"), join(resources, "styles/terminal.css"));
await cp(join(webPublic, "icon.png"), join(resources, "assets/icon.png"));
await cp(createRequire(import.meta.url).resolve("@xterm/xterm/css/xterm.css"), join(resources, "styles/xterm.css"));
await bundle({
  configFile: false,
  root: packageRoot,
  logLevel: "warn",
  build: {
    outDir: resources,
    emptyOutDir: false,
    lib: { entry: join(packageRoot, "src/adapter/index.js"), formats: ["iife"], name: "IdelAdapter", fileName: () => "extra-runtime.js" },
  },
});

await javelle("jvl", "src/main/resources", "--check", "--strict");
await javelle("build", "--mode", "web", "--skip-maven", "--inline-routes", "--fail-on-missing-assets");

const built = join(stage, "target/javelle/web");
await rm(dist, { recursive: true, force: true });
await rename(built, dist);
for (const report of ["asset-manifest.json", "build.json", "javelle-runtime.plan.json", ".well-known"]) {
  await rm(join(dist, report), { recursive: true, force: true });
}
await rename(join(dist, "index.html"), join(dist, "terminal.html"));
// The landing page is the same in both versions.
for (const file of ["index.html", "landing.js", "api-client.js", "style.css", "icon.png"]) {
  await cp(join(webPublic, file), join(dist, file));
}
const page = await readFile(join(dist, "terminal.html"), "utf8");
if (!page.includes("__IDEL_API_AUTH_TOKEN__") || /<script(?![^>]*\bnonce="__JAVELLE_CSP_NONCE__")/i.test(page)) {
  throw new Error("dist/terminal.html is missing the access-token or script-code placeholders the IDEL server fills in.");
}
process.stdout.write(`Built ${(await readdir(dist, { recursive: true })).length} files in packages/web-javelle/dist\n`);

async function checkJava() {
  const found = await run(java, ["-version"]).then(({ stderr }) => stderr, () => "");
  if (Number(/version "(\d+)/.exec(found)?.[1]) >= 21) return;
  const version = found.split("\n").find((line) => line.includes("version")) ?? "no Java";
  process.stderr.write(
    `Building the web terminal needs Java 21 or newer, and this computer has ${version}. Install it, or set JAVA_HOME.\n` +
      "The classic screens need no Java: pnpm ui:classic\n",
  );
  process.exit(1);
}

async function javelle(...args) {
  try {
    await run(java, ["-Dfile.encoding=UTF-8", "-jar", tool, ...args], { cwd: stage, maxBuffer: 1 << 26 });
  } catch (error) {
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`.split("\n").filter((line) => line && !line.startsWith("Picked up ")).join("\n");
    // The error itself repeats all of this output and the whole command line.
    process.stderr.write(`javelle ${args[0]} failed:\n${output || error.message}\n`);
    process.exit(1);
  }
}
