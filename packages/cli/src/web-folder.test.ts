import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { webFolder } from "./web-folder.js";

let root: string;
let base: URL;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "idel-web-folder-"));
  base = pathToFileURL(join(root, "packages/cli/dist/main.js"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function pages(folder: string): Promise<string> {
  const path = join(root, "packages", folder);
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "terminal.html"), "");
  return join(path, "/");
}

describe("the pages idel ui serves", () => {
  it("takes the bundled pages before those of the checkout", async () => {
    const source = await pages("web/public");
    expect(webFolder(["--port", "0"], base)).toEqual({ path: source, args: ["--port", "0"] });
    const bundled = await pages("cli/web");
    expect(webFolder([], base)).toEqual({ path: bundled, args: [] });
  });

  it("takes the Javelle version only when asked to", async () => {
    const standard = await pages("web/public");
    const javelle = await pages("web-javelle/dist");
    expect(webFolder([], base)).toEqual({ path: standard, args: [] });
    expect(webFolder(["--port", "0", "--javelle"], base)).toEqual({ path: javelle, args: ["--port", "0"] });
  });

  it("says how to get pages that are missing", async () => {
    expect(webFolder([], base)).toEqual({ error: expect.stringContaining("Reinstall") });
    await pages("web/public");
    expect(webFolder(["--javelle"], base)).toEqual({ error: expect.stringContaining("pnpm build:javelle") });
  });
});
