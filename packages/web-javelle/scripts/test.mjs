// Runs the browser tests of the web terminal on the Javelle build in dist/.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const pages = join(import.meta.dirname, "../dist");
if (!existsSync(join(pages, "terminal.html"))) {
  process.stderr.write("Build the Javelle pages first: pnpm build:javelle\n");
  process.exit(1);
}
const { status } = spawnSync(
  process.execPath,
  ["--test", "--test-reporter=spec", ...process.argv.slice(2), join(import.meta.dirname, "../../web/browser/terminal.test.mjs")],
  { stdio: "inherit", env: { ...process.env, IDEL_TEST_PAGES: pages } },
);
process.exit(status ?? 1);
