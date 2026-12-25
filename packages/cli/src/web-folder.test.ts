import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { uiArguments } from "./web-folder.js";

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
  it("opens the Javelle pages, and the classic ones when asked to", async () => {
    const javelle = await pages("web-javelle/dist");
    const classic = await pages("web/public");
    expect(uiArguments([], base)).toEqual({ args: ["serve", "--static", javelle, "--open"] });
    expect(uiArguments(["--port", "0", "--classic"], base)).toEqual({
      args: ["serve", "--static", classic, "--open", "--port", "0"],
    });
  });

  it("finds both in an installed package", async () => {
    const javelle = await pages("cli/web-javelle");
    const classic = await pages("cli/web");
    expect(uiArguments([], base)).toEqual({ args: ["serve", "--static", javelle, "--open"] });
    expect(uiArguments(["--classic"], base)).toEqual({ args: ["serve", "--static", classic, "--open"] });
  });

  it("takes the pages of a checkout before the copies that packaging left there", async () => {
    await pages("cli/web-javelle");
    const built = await pages("web-javelle/dist");
    expect(uiArguments([], base)).toEqual({ args: ["serve", "--static", built, "--open"] });
  });

  it("opens no browser when another program shows the pages", async () => {
    const javelle = await pages("web-javelle/dist");
    expect(uiArguments(["--no-open", "--port", "0"], base)).toEqual({ args: ["serve", "--static", javelle, "--port", "0"] });
  });

  it("never opens the other version unasked", async () => {
    await pages("web/public");
    expect(uiArguments([], base)).toEqual({ error: expect.stringMatching(/pnpm build:javelle.*idel ui --classic/) });
  });
});
