import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, firefox } from "playwright-core";

import { OpenLogWriter } from "@openexecution/openlogs";
import { defaultPolicy } from "@openexecution/policy";
import { Registry } from "@openexecution/registry";
import { Runtime } from "@openexecution/runtime";
import { startServer } from "@openexecution/server";

const registry = await Registry.loadCore();

/** The pages to test: the classic ones, or those in the folder named by IDEL_TEST_PAGES. */
const pages = process.env.IDEL_TEST_PAGES
  ? resolve(process.env.IDEL_TEST_PAGES)
  : fileURLToPath(new URL("../public", import.meta.url));

const inFirefox = () => /^firefox/i.test(basename(process.env.IDEL_TEST_BROWSER ?? ""));
/** What Firefox calls a finger. It has one kind of pointer for all its pages. */
const COARSE = 1;

/** Chrome or Firefox from IDEL_TEST_BROWSER, or the Chrome installed on this machine. */
export function launchBrowser({ touch = false } = {}) {
  const executablePath = process.env.IDEL_TEST_BROWSER;
  if (inFirefox()) {
    // A Firefox as Mozilla ships it. The first setting and the variable keep it off the network.
    const firefoxUserPrefs = {
      "services.settings.server": "data:,#none/v1",
      ...(touch ? { "ui.primaryPointerCapabilities": COARSE, "ui.allPointerCapabilities": COARSE } : {}),
    };
    const env = { ...process.env, MOZ_REMOTE_SETTINGS_DEVTOOLS: "1" };
    return firefox.launch({ channel: "moz-firefox", executablePath, env, firefoxUserPrefs });
  }
  return chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
}

/**
 * A real server and the real page, in a workspace of its own. The AI provider
 * is a script, so no test needs a key or the network.
 */
export async function openTerminal(browser, options = {}) {
  const { agent, files = {}, policy = defaultPolicy(), context: contextOptions, native = false, server: serverOptions = {}, firstVisit = false } = options;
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

  const ownBrowser = contextOptions?.hasTouch && inFirefox() ? await launchBrowser({ touch: true }) : undefined;
  let context;
  /** Everything that would keep the test run alive, and the workspace. */
  const close = async () => {
    await context?.close();
    await ownBrowser?.close();
    await server.close();
    // The shell's exit is logged a moment after the server closes.
    await rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  };
  const problems = [];
  let page;
  try {
    context = await (ownBrowser ?? browser).newContext({ viewport: { width: 1280, height: 800 }, ...contextOptions });
    // Firefox runs this on the blank first page too, which has no storage.
    if (!firstVisit) await context.addInitScript(() => {
      if (location.protocol === "http:") localStorage.setItem("idel.setup.dismissed", "1");
    });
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
