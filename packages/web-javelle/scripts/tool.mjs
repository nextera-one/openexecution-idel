// The Javelle command-line tool, fixed to one version and checked before use.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const packageRoot = join(import.meta.dirname, "..");
const pin = JSON.parse(await readFile(join(packageRoot, "javelle.tool.json"), "utf8"));
const jarPath = join(packageRoot, ".build", "tool", `javelle-cli-${pin.version}.jar`);

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** Path of the pinned tool, downloaded on first use. Its checksum is compared on every call. */
export async function javelleTool() {
  const present = await sha256(jarPath).catch(() => undefined);
  if (present === pin.sha256) return jarPath;
  process.stdout.write(`Downloading Javelle ${pin.version} (${Math.round(pin.size / 1e6)} MB)\n`);
  await mkdir(dirname(jarPath), { recursive: true });
  const partial = `${jarPath}.${process.pid}.part`;
  try {
    await writeFile(partial, await download());
    const found = await sha256(partial);
    if (found !== pin.sha256) {
      throw new Error(`Javelle ${pin.version} from ${pin.url} has checksum ${found}, expected ${pin.sha256}. Nothing was run.`);
    }
    await rename(partial, jarPath);
  } finally {
    await rm(partial, { force: true });
  }
  return jarPath;
}

async function download() {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const reply = await fetch(pin.url, { signal: AbortSignal.timeout(300_000) });
      if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
      return Buffer.from(await reply.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw new Error(`Could not download ${pin.url}: ${error.message}`, { cause: error });
      await new Promise((done) => setTimeout(done, attempt * 2000));
    }
  }
}
