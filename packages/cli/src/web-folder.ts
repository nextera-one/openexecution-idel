import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Where a build of the terminal's pages can be: in the installed package, or in a source checkout. */
const FOLDERS = {
  standard: ["../web/", "../../web/public/"],
  javelle: ["../web-javelle/", "../../web-javelle/dist/"],
};

const MISSING = {
  standard: "IDEL web assets are missing. Reinstall the CLI package.",
  javelle:
    "The Javelle version of the terminal is not built. It is on trial and only runs from a source checkout: " +
    "run `pnpm build:javelle` there (needs Java 21), then `idel ui --javelle` again.",
};

export type WebFolder = { path: string; args: string[] } | { error: string };

/** The pages that `idel ui` serves, and the arguments left for the server. */
export function webFolder(args: readonly string[], base: string | URL = import.meta.url): WebFolder {
  const version = args.includes("--javelle") ? "javelle" : "standard";
  const path = FOLDERS[version]
    .map((folder) => fileURLToPath(new URL(folder, base)))
    .find((folder) => existsSync(join(folder, "terminal.html")));
  return path === undefined ? { error: MISSING[version] } : { path, args: args.filter((arg) => arg !== "--javelle") };
}
