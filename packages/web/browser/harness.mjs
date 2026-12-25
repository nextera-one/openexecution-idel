import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

import { OpenLogWriter } from "@openexecution/openlogs";
import { defaultPolicy } from "@openexecution/policy";
import { Registry } from "@openexecution/registry";
import { Runtime } from "@openexecution/runtime";
import { startServer } from "@openexecution/server";

const registry = await Registry.loadCore();

/** The pages to test: today's, or another build of them named by IDEL_TEST_PAGES. */
const pages = process.env.IDEL_TEST_PAGES
  ? resolve(process.env.IDEL_TEST_PAGES)
  : fileURLToPath(new URL("../public", import.meta.url));

/** Chrome from IDEL_TEST_BROWSER, or the one installed on this machine. */
export function launchBrowser() {
  const executablePath = process.env.IDEL_TEST_BROWSER;
  return chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
}

/**
 * A real server and the real page, in a workspace of its own. The AI provider
 * is a script, so no test needs a key or the network.
 */
export async function openTerminal(browser, options = {}) {
  const { agent, files = {}, policy = defaultPolicy(), context: contextOptions, native = false, server: serverOptions = {} } = options;
  // Not the temp folder: on macOS writes there are HIGH risk and only dry-run.
  const cwd = await mkdtemp(join(homedir(), "idel-browser-"));
  for (const [name, content] of Object.entries(files)) await writeFile(join(cwd, name), content);
  const runtime = new Runtime({
    registry,
    policy,
    logWriter: new OpenLogWriter({ path: join(cwd, ".log", "openlogs.jsonl"), keyPath: join(cwd, ".log", "key.json") }),
  });
  const server = await startServer({
    runtime,
    cwd,
    port: 0,
    staticDir: pages,
    allowNativeTerminal: native,
    ...serverOptions,
    ...(agent ? { agents: { default: "claude-code", providers: { "claude-code": () => agent } } } : {}),
  });

  let context;
  /** Everything that would keep the test run alive, and the workspace. */
  const close = async () => {
    await context?.close();
    await server.close();
    // The shell's exit is logged a moment after the server closes.
    await rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  };
  const problems = [];
  let page;
  try {
    context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...contextOptions });
    await context.addInitScript(() => localStorage.setItem("idel.setup.dismissed", "1"));
    page = await context.newPage();
    page.on("pageerror", (error) => problems.push(error.stack ?? error.message));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`${message.text()} ${message.location().url}`);
    });
    page.setDefaultTimeout(10_000);
    await page.goto(`${server.url}/terminal.html`);
    await page.waitForFunction(() => {
      const status = document.getElementById("status");
      return status !== null && !/connecting/i.test(status.textContent);
    });
  } catch (error) {
    await close();
    throw error;
  }

  return {
    page,
    cwd,
    server,
    /** Script errors, failed assets, and content-security violations. */
    problems,
    input: page.locator("#input"),
    async run(command) {
      await page.fill("#input", command);
      await page.press("#input", "Enter");
    },
    /** Result cards in the visible tab. */
    results: page.locator(".term-output:not([hidden]) .execution-review"),
    close,
  };
}
