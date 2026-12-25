import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Where the pages of the terminal can be: in a source checkout, or in the installed package.
 * The checkout comes first, because packaging leaves copies in it that grow old.
 */
const FOLDERS = {
  javelle: ["../../web-javelle/dist/", "../web-javelle/"],
  classic: ["../../web/public/", "../web/"],
};

const MISSING =
  "The pages of the terminal are missing. In a source checkout, build them with `pnpm build:javelle` (needs Java 21), " +
  "or open the classic screens with `idel ui --classic`. Otherwise, reinstall the CLI package.";

/** The `idel serve` arguments that `idel ui` stands for. */
export function uiArguments(
  args: readonly string[],
  base: string | URL = import.meta.url,
): { args: string[] } | { error: string } {
  const path = FOLDERS[args.includes("--classic") ? "classic" : "javelle"]
    .map((folder) => fileURLToPath(new URL(folder, base)))
    .find((folder) => existsSync(join(folder, "terminal.html")));
  if (path === undefined) return { error: MISSING };
  const open = args.includes("--no-open") ? [] : ["--open"];
  return { args: ["serve", "--static", path, ...open, ...args.filter((arg) => arg !== "--classic" && arg !== "--no-open")] };
}
