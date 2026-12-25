#!/usr/bin/env node
import { access, cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const pnpmCli = process.env.npm_execpath;
if (!pnpmCli) throw new Error("check:package must be run through pnpm");

const manifest = JSON.parse(await readFile(resolve(root, "packages/openlogs/package.json"), "utf8"));
const declared = manifest.dependencies?.["@nextera.one/tps-standard"];
if (typeof declared !== "string" || declared.startsWith("file:")) {
  throw new Error("published OpenLogs manifest must not expose a repository-relative TPS dependency");
}

const out = await mkdtemp(join(tmpdir(), "idel-pack-check-"));
try {
  const packed = spawnSync(
    process.execPath,
    [
      pnpmCli,
      "--config.node-linker=hoisted",
      "--filter",
      "@openexecution/openlogs",
      "pack",
      "--pack-destination",
      out,
    ],
    { cwd: root, encoding: "utf8" },
  );
  if (packed.status !== 0) throw new Error(packed.stderr || packed.stdout || "pnpm pack failed");
  const tarball = (await readdir(out)).find((name) => name.endsWith(".tgz"));
  if (!tarball) throw new Error("pnpm pack did not create a tarball");
  const listing = spawnSync("tar", ["-tzf", join(out, tarball)], { encoding: "utf8" });
  if (listing.status !== 0) throw new Error(listing.stderr || "could not inspect package tarball");
  for (const required of [
    "package/dist/index.js",
    "package/node_modules/@nextera.one/openlogs-sdk/package.json",
    "package/node_modules/@nextera.one/tps-standard/package.json",
    "package/node_modules/@nextera.one/tps-standard/dist/esm/index.js",
  ]) {
    if (!listing.stdout.split(/\r?\n/).includes(required)) {
      throw new Error(`OpenLogs package is missing ${required}`);
    }
  }

  const deployDir = join(out, "deploy");
  const deployed = spawnSync(
    process.execPath,
    [pnpmCli, "--filter", "@openexecution/cli", "deploy", "--prod", deployDir],
    { cwd: root, encoding: "utf8" },
  );
  if (deployed.status !== 0) throw new Error(deployed.stderr || deployed.stdout || "pnpm deploy failed");
  for (const required of [
    join(deployDir, "dist/main.js"),
    join(
      deployDir,
      "node_modules/@openexecution/openlogs/node_modules/@nextera.one/tps-standard/dist/esm/index.js",
    ),
  ]) {
    await access(required);
  }
  await cp(join(root, "registries/core"), join(deployDir, "node_modules/@openexecution/registry/registries/core"), { recursive: true });
  await import("../packages/cli/scripts/copy-web.mjs");
  for (const pages of ["web-javelle", "web"]) {
    await cp(join(root, "packages/cli", pages), join(deployDir, pages), { recursive: true });
  }
  const cli = spawnSync(process.execPath, [join(deployDir, "bin/idel.js"), "version"], { cwd: out, encoding: "utf8" });
  if (cli.status !== 0 || !cli.stdout.startsWith("idel ")) throw new Error(cli.stderr || "deployed CLI failed");
  const smoke = spawnSync(process.execPath, [join(root, "scripts/artifact-smoke.mjs"), deployDir], { cwd: out, encoding: "utf8" });
  if (smoke.status !== 0) throw new Error(smoke.stderr || smoke.stdout || "deployed runtime smoke failed");
  process.stdout.write(smoke.stdout);
  process.stdout.write(
    "package check passed: OpenLogs bundles TPS and the CLI deploy artifact is self-contained\n",
  );
} finally {
  await rm(out, { recursive: true, force: true });
}
