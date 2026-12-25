import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { launchBrowser, openTerminal } from "./harness.mjs";

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(() => browser?.close());

/** Open a terminal, run the steps, and require that the page reported no errors. */
function check(name, options, steps) {
  it(name, async () => {
    const terminal = await openTerminal(browser, options);
    try {
      await steps(terminal);
      assert.deepEqual(terminal.problems, []);
    } catch (error) {
      const shown = await terminal.page.locator("body").innerText().catch(() => "(page is gone)");
      console.error(`${name}: the page showed\n${shown.slice(0, 3_000)}\n${terminal.problems.join("\n")}`);
      throw error;
    } finally {
      await terminal.close();
    }
  });
}

const visible = (locator) => locator.waitFor({ state: "visible" });
const hidden = (locator) => locator.waitFor({ state: "hidden" });
const rule = (command, action) => ({ rules: [{ match: { command }, action }, { match: {}, action: "allow" }] });

describe("web terminal", { concurrency: 4 }, () => {
  check("runs a command and records it", { files: { "note.txt": "hello from disk\n" } }, async ({ page, run, results, cwd }) => {
    await run("create.file name=made.txt");
    await visible(results.filter({ hasText: "executed" }));
    assert.equal(await readFile(join(cwd, "made.txt"), "utf8"), "");
    await run("read.file name=note.txt");
    await visible(page.getByText("hello from disk"));
    await page.waitForFunction(() => document.querySelectorAll("#logs > *").length >= 2);
    await page.click("#verify-logs");
    await page.waitForFunction(() => /verified|intact|valid/i.test(document.getElementById("audit-verify-status").textContent));
  });

  check("shows why a command was blocked", { policy: rule("show.path", "block") }, async ({ run, results }) => {
    await run("show.path");
    await visible(results.filter({ hasText: "BLOCKED. No files were changed." }));
  });

  for (const [button, outcome] of [["Approve", "executed"], ["Decline", "BLOCKED"]]) {
    check(`asks before a command the policy holds back: ${button}`, { policy: rule("create.file", "approval_required") }, async ({ page, run, results, cwd }) => {
      await run("create.file name=held.txt");
      await page.locator(".approval").getByRole("button", { name: button, exact: true }).click();
      await visible(results.nth(1).filter({ hasText: outcome }));
      const exists = await readFile(join(cwd, "held.txt")).then(() => true, () => false);
      assert.equal(exists, button === "Approve");
    });
  }

  check("completes, shows risk while typing, and recalls history", {}, async ({ page, run, input, results }) => {
    // Tab right after typing waits for the list of the whole word, whatever is shown until then.
    await input.pressSequentially("create.");
    await visible(page.locator("#completions li", { hasText: "create.archive" }));
    await input.pressSequentially("fi");
    await input.press("Tab");
    await page.waitForFunction(() => document.getElementById("input").value === "create.file ");
    await visible(page.locator("#completions li", { hasText: "name=" }));
    await input.pressSequentially("na");
    await visible(page.locator("#completions li", { hasText: "name=" }));
    await input.press("Tab");
    await page.waitForFunction(() => document.getElementById("input").value === "create.file name=");
    await input.fill("remove.folder name=dist");
    await page.waitForFunction(() => /high/i.test(document.getElementById("risk-indicator").textContent));
    await input.fill("");
    await run("show.path");
    await results.nth(0).waitFor();
    await run("list.folder");
    await results.nth(1).waitFor();
    // A late answer for the submitted line must not reopen the list and take the arrow keys.
    await page.waitForTimeout(300);
    assert.equal(await page.locator("#completions").isVisible(), false);
    await input.press("ArrowUp");
    assert.equal(await input.inputValue(), "list.folder");
    await input.press("ArrowUp");
    assert.equal(await input.inputValue(), "show.path");
    await input.press("ArrowDown");
    await input.press("ArrowDown");
    assert.equal(await input.inputValue(), "");
  });

  check("suggests the next command from history", {}, async ({ page, run, input, results }) => {
    const ghost = page.locator("#ghost-rest");
    const shows = (text) => page.waitForFunction((want) => document.getElementById("ghost-rest").textContent === want, text);
    let count = 0;
    for (const name of ["a", "b"]) {
      for (const command of [`create.folder name=${name}`, `create.file name=${name}/index.md`]) {
        await run(command);
        await results.nth(count++).waitFor();
      }
    }
    await run("create.folder name=c");
    await shows("create.file name=c/index.md");
    await input.press("ArrowRight");
    assert.equal(await input.inputValue(), "create.file name=c/index.md");
    assert.equal(await ghost.textContent(), "");

    await input.fill("create.folder name=a");
    await input.fill("read");
    await shows(".file");
    await input.fill("touch notes.md");
    await shows("  ⇥ create.file name=notes.md");
    await input.press("Tab");
    assert.equal(await input.inputValue(), "create.file name=notes.md");

    await input.fill("");
    await input.press("Tab");
    await page.locator("#completions li", { hasText: "create.file name=c/index.md" }).click();
    assert.equal(await input.inputValue(), "create.file name=c/index.md");
    assert.equal(await results.count(), 5);
  });

  check("runs batches, and stops at the first failure", {}, async ({ page, run, results, input }) => {
    await run("create.folder name=a && create.file name=a/b.txt");
    await visible(results.nth(1));
    await page.click("#batch-toggle");
    await input.fill("create.file name=one.txt\nread.file name=missing.txt\ncreate.file name=two.txt");
    await input.press("Control+Enter");
    await visible(page.locator(".term-output").getByText("batch stopped at step 2; 1 step(s) skipped"));
  });

  check("keeps the order of a long session, and clears parts of it", {}, async ({ page, run, results, input }) => {
    const steps = () => page.locator(".term-output .line", { hasText: /batch \d+\/30>/ }).evaluateAll((lines) => lines.map((line) => Number(/\d+/.exec(line.textContent)[0])));
    const from = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => first + index);
    await page.click("#batch-toggle");
    await input.fill(Array(30).fill("show.path").join("\n"));
    await input.press("Control+Enter");
    // In thirds, because every step starts a program, which takes Windows about half a second.
    for (const last of [9, 19, 29]) await visible(results.nth(last));
    assert.deepEqual(await steps(), from(1, 30));
    // The newest result is in view, not below the edge.
    await page.waitForFunction(() => {
      const last = [...document.querySelectorAll(".execution-review")].at(-1).getBoundingClientRect();
      return last.bottom <= document.querySelector(".term-output:not([hidden])").getBoundingClientRect().bottom;
    });
    await page.click("#batch-toggle");
    // The last step, then the command, the count, and the first 20 steps.
    await run("clear.last limit=2");
    await hidden(results.nth(29));
    await run("clear.first limit=42");
    await hidden(results.nth(9));
    assert.deepEqual(await steps(), from(21, 29));
    await run("list.folder");
    await visible(results.nth(9));
    assert.match(await results.last().textContent(), /list\.folder/);
  });

  check("copies selected text with the copy key, and otherwise empties the line with Ctrl+C", {}, async ({ page, input }) => {
    const pressed = () => page.locator(".term-output .line", { hasText: "^C" }).count();
    await input.fill("show.path");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+c");
    assert.equal(await input.inputValue(), "show.path");
    assert.equal(await pressed(), 0);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ControlOrMeta+v");
    assert.equal(await input.inputValue(), "show.pathshow.path");
    // As with Caps Lock on.
    await page.keyboard.press("Control+C");
    await page.waitForFunction(() => document.getElementById("input").value === "");
    assert.equal(await pressed(), 1);
    // On a Mac the key copies nothing, so it empties the line even with text selected.
    await page.evaluate(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));
    await input.fill("show.path");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Control+c");
    await page.waitForFunction(() => document.getElementById("input").value === "");
    assert.equal(await pressed(), 2);
  });

  check("opens and closes tabs with the keyboard", {}, async ({ page, run, results }) => {
    await run("show.path");
    await results.waitFor();
    await page.click("#new-terminal");
    const tabs = page.getByRole("tab");
    assert.equal(await tabs.count(), 2);
    assert.equal(await tabs.nth(1).getAttribute("aria-selected"), "true");
    assert.equal(await results.count(), 0);
    await tabs.nth(1).focus();
    await page.keyboard.press("ArrowLeft");
    assert.equal(await tabs.nth(0).getAttribute("aria-selected"), "true");
    assert.equal(await results.count(), 1);
    await tabs.nth(1).focus();
    await page.keyboard.press("Delete");
    assert.equal(await tabs.count(), 1);
  });

  check("opens every dialog from the actions menu and closes it with Escape", {}, async ({ page }) => {
    for (const [button, dialog] of [
      ["search-open", "search-dialog"],
      ["palette-open", "palette-dialog"],
      ["workflow-open", "workflow-dialog"],
      ["dictionary-open", "dictionary-dialog"],
      ["knowledge-open", "knowledge-dialog"],
      ["policy-open", "policy-dialog"],
      ["setup-open", "setup-check-dialog"],
      ["preferences-open", "preferences-dialog"],
    ]) {
      await page.click("#actions-menu-open");
      await page.click(`#${button}`);
      await visible(page.locator(`#${dialog}`));
      await page.keyboard.press("Escape");
      await hidden(page.locator(`#${dialog}`));
    }
    await page.click("#connect-open");
    await visible(page.locator("#connect-dialog"));
  });

  check("finds commands in the dictionary, the palette, and past output", {}, async ({ page, run, results, input }) => {
    await run("show.path");
    await results.waitFor();
    await page.keyboard.press("Control+Shift+F");
    await page.fill("#search-input", "show.path");
    await page.locator("#search-results > *").first().waitFor();
    await page.keyboard.press("Escape");

    await page.keyboard.press("Control+K");
    await page.fill("#palette-search", "list.folder");
    await visible(page.locator("#palette-results").getByText("list.folder").first());
    await page.keyboard.press("Enter");
    assert.match(await input.inputValue(), /^list\.folder/);

    await page.click("#actions-menu-open");
    await page.click("#dictionary-open");
    await page.fill("#dictionary-search", "mkdir");
    await visible(page.locator("#dictionary-results").getByText("create.folder").first());
  });

  check("opens the setup check until told not to, and starts with safe choices", { firstVisit: true }, async ({ page }) => {
    const setup = page.locator("#setup-check-dialog");
    await visible(setup);
    await page.keyboard.press("Escape");
    await hidden(setup);
    await page.reload();
    await visible(setup);
    await page.click("#setup-dismiss");
    await page.reload();
    await page.locator("#status", { hasText: "online" }).waitFor();
    await page.waitForTimeout(700);
    await hidden(setup);
    await page.click("#actions-menu-open");
    await page.click("#preferences-open");
    assert.equal(await page.locator("#pref-auto-approve-patterns").inputValue(), "list.*\nshow.*\nexplain.*\ncheck.*");
    assert.equal(await page.locator("#pref-auto-approve").isChecked(), false);
  });

  check("explains a policy decision without running it", {}, async ({ page }) => {
    await page.click("#actions-menu-open");
    await page.click("#policy-open");
    await page.fill("#policy-command", "remove.folder name=dist");
    await page.click("#policy-evaluate");
    await page.waitForFunction(() => /high/i.test(document.getElementById("policy-result").textContent));
    assert.equal(await page.locator("#logs").getByText("remove.folder").count(), 0);
  });

  check("saves and runs a workflow", {}, async ({ page, run, results }) => {
    await page.click("#actions-menu-open");
    await page.click("#workflow-open");
    await page.fill("#workflow-name", "setup");
    await page.fill("#workflow-command", "create.folder name=w");
    await page.click("#workflow-save");
    await visible(page.locator("#workflow-list").getByText("setup").first());
    await page.keyboard.press("Escape");
    await run("run.workflow name=setup");
    await visible(results.filter({ hasText: "create.folder" }));
  });

  check("keeps appearance choices after a reload", {}, async ({ page }) => {
    await page.click("#appearance-menu-open");
    await page.click('#appearance-menu-dialog [data-theme="light"]');
    await page.click('#appearance-menu-dialog [data-palette="green"]');
    const classes = () => page.evaluate(() => document.body.className);
    const chosen = await classes();
    assert.match(chosen, /light/);
    await page.reload();
    await page.getByRole("tab").first().waitFor();
    assert.equal(await classes(), chosen);
  });

  check("edits a file", { files: { "note.txt": "before\n" } }, async ({ page, run, cwd }) => {
    await run("open.editor file=note.txt");
    const editor = page.locator("textarea:not(#input):visible").first();
    await editor.waitFor();
    assert.equal(await editor.inputValue(), "before\n");
    await editor.fill("after\n");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    for (let tries = 0; tries < 50 && (await readFile(join(cwd, "note.txt"), "utf8")) !== "after\n"; tries++) await page.waitForTimeout(50);
    assert.equal(await readFile(join(cwd, "note.txt"), "utf8"), "after\n");
    await page.getByRole("button", { name: "Save As", exact: true }).click();
    const path = page.locator("#question-text");
    assert.equal(await path.inputValue(), "note.txt");
    await path.fill("copy.txt");
    await path.press("Enter");
    await visible(page.getByRole("tab", { name: "copy.txt" }));
    assert.equal(await readFile(join(cwd, "copy.txt"), "utf8"), "after\n");
  });

  check("finds, replaces and undoes in the editor", { files: { "note.txt": "one two\nOne three\n" } }, async ({ page, run }) => {
    await run("open.editor file=note.txt");
    const editor = page.locator("textarea:not(#input):visible").first();
    await editor.press("ControlOrMeta+f");
    await page.keyboard.type("one");
    await page.waitForFunction(() => document.querySelector(".editor-match").textContent === "0/2");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".editor-match").textContent === "1/2");
    assert.equal(await editor.evaluate((field) => field.value.slice(field.selectionStart, field.selectionEnd)), "one");
    await page.getByRole("textbox", { name: "Replace" }).fill("1");
    await page.getByRole("button", { name: "All", exact: true }).click();
    assert.equal(await editor.inputValue(), "1 two\n1 three\n");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    assert.equal(await editor.inputValue(), "one two\nOne three\n");
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    assert.equal(await editor.inputValue(), "1 two\n1 three\n");
  });

  check("asks before unsaved work would be lost", { files: { "note.txt": "before\n" } }, async ({ page, run, input }) => {
    await run("open.editor file=note.txt");
    const editor = page.locator("textarea:not(#input):visible").first();
    await editor.fill("after\n");
    await page.keyboard.press("F5");
    await visible(page.locator("#page-reload-dialog"));
    await page.keyboard.press("Escape");
    await hidden(page.locator("#page-reload-dialog"));
    assert.equal(await editor.inputValue(), "after\n");
    const question = page.locator("#question-dialog");
    const asked = (title) => visible(question.getByRole("heading", { name: title }));
    await page.getByRole("button", { name: "Reload", exact: true }).click();
    await asked("Discard unsaved changes to note.txt?");
    await page.click("#question-no");
    await hidden(question);
    await page.getByRole("button", { name: "Close note.txt" }).click();
    await asked("Close note.txt without saving?");
    await page.keyboard.press("Escape");
    await hidden(question);
    assert.equal(await editor.inputValue(), "after\n");
    await page.getByRole("button", { name: "Reload", exact: true }).click();
    await page.click("#question-yes");
    await visible(page.locator(".editor-status:visible", { hasText: "reloaded" }));
    assert.equal(await editor.inputValue(), "before\n");
    await editor.fill("after\n");
    await page.getByRole("button", { name: "Close note.txt" }).click();
    await asked("Close note.txt without saving?");
    assert.equal(await page.evaluate(() => document.activeElement.id), "question-yes");
    await page.click("#question-yes");
    await hidden(question);
    await visible(input);
  });

  check("saves the terminal as an image", {}, async ({ page, run, results }) => {
    await run("show.path");
    await results.waitFor();
    const echoed = page.locator(".line.cmd").last();
    await echoed.hover();
    await echoed.getByRole("button", { name: "Shot", exact: true }).click();
    await visible(page.locator("#screenshot-dialog"));
    const [image] = await Promise.all([page.waitForEvent("download"), page.click("#screenshot-download")]);
    assert.match(image.suggestedFilename(), /^idel-visible-.*\.png$/);
    const bytes = await readFile(await image.path());
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    assert.ok(bytes.length > 2_000, `image of only ${bytes.length} bytes`);
  });

  check("hides secrets in an image unless told not to", { files: { "env.txt": "password=hunter22\nthe blue house\n" } }, async ({ page, run, results }) => {
    await run("read.file name=env.txt");
    await visible(results.filter({ hasText: "the blue house" }));
    await page.evaluate(() => {
      window.drawn = "";
      CanvasRenderingContext2D.prototype.fillText = new Proxy(Reflect.get(CanvasRenderingContext2D.prototype, "fillText"), {
        apply(draw, canvas, args) {
          window.drawn += `${args[0]}\n`;
          return Reflect.apply(draw, canvas, args);
        },
      });
    });
    const save = async () => {
      await page.evaluate(() => { window.drawn = ""; });
      await Promise.all([page.waitForEvent("download"), page.click("#screenshot-download")]);
      return page.evaluate(() => window.drawn);
    };
    const line = page.locator(".line.cmd").last();
    await line.hover();
    await line.getByRole("button", { name: "Shot", exact: true }).click();
    await page.fill("#screenshot-redact-text", "blue");
    const hidden = await save();
    assert.match(hidden, /password=/);
    assert.doesNotMatch(hidden, /hunter22|blue/);
    // The drawn switch lies over the checkbox, so the click has to go through it.
    await page.locator("#screenshot-redact").click({ force: true });
    assert.match(await save(), /password=hunter22\nthe blue house/);
  });

  check("keeps the clipboard out when told to", { context: { permissions: ["clipboard-read", "clipboard-write"] } }, async ({ page, input }) => {
    await page.evaluate(() => navigator.clipboard.writeText("show.path"));
    await input.press("ControlOrMeta+v");
    assert.equal(await input.inputValue(), "show.path");
    await page.evaluate(() => localStorage.setItem("idel.blockPaste", "true"));
    await page.reload();
    await page.waitForFunction(() => document.body.classList.contains("paste-blocked"));
    await input.press("ControlOrMeta+v");
    await visible(page.getByText("Paste is blocked by Preferences.").first());
    assert.equal(await input.inputValue(), "");
  });

  check("copies nothing when told to", { context: { permissions: ["clipboard-read", "clipboard-write"] } }, async ({ page, run }) => {
    const copied = () => page.evaluate(() => navigator.clipboard.readText());
    const copy = page.locator(".line.cmd", { hasText: "show.path" }).last().getByRole("button", { name: /^(Copy|Copied|Blocked)$/ });
    await run("show.path");
    await copy.click();
    await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes("show.path"));
    await page.evaluate(async () => {
      await navigator.clipboard.writeText("before");
      localStorage.setItem("idel.blockCopy", "true");
    });
    await page.reload();
    await page.waitForFunction(() => document.body.classList.contains("copy-blocked"));
    await run("show.path");
    await copy.click();
    await visible(page.getByText("Copy is blocked by Preferences.").first());
    await page.click("#actions-menu-open");
    await page.click("#search-open");
    await page.fill("#search-input", "show.path");
    await page.locator("#search-dialog").getByRole("button", { name: "Copy", exact: true }).first().click();
    await visible(page.locator("#search-dialog").getByRole("button", { name: "Blocked", exact: true }).first());
    await page.keyboard.press("Escape");
    await page.click("#connect-open");
    await page.click("#connect-copy-ssh");
    await visible(page.locator("#connect-status", { hasText: "Copy is blocked by Preferences." }));
    assert.equal(await copied(), "before");
  });

  check("works with another server", {}, async ({ page, run, results, server, cwd, problems }) => {
    const other = await openTerminal(browser, { server: { cors: true }, files: { "other.txt": "from the other server" } });
    try {
      const open = async (url, token) => {
        await page.click("#connect-open");
        await visible(page.locator("#connect-status", { hasText: "Current:" }));
        await page.fill("#connect-url", url);
        await page.fill("#connect-token", token);
      };
      await open("http://", "");
      await page.click("#connect-apply");
      await visible(page.locator("#connect-status", { hasText: "Invalid server URL." }));
      await page.fill("#connect-url", "http://127.0.0.1:9");
      await page.click("#connect-apply");
      await visible(page.locator("#connect-status", { hasText: "Connection failed:" }));
      await visible(page.locator("#status", { hasText: "online" }));
      await page.keyboard.press("Escape");
      // The browser itself reports the port it refused.
      assert.deepEqual(problems.splice(0).filter((problem) => !problem.includes("127.0.0.1:9/")), []);

      await open(other.server.url, other.server.authToken);
      await page.click("#connect-test");
      await visible(page.locator("#connect-status", { hasText: "OK: idel" }));
      await page.click("#connect-apply");
      await visible(page.locator(".line", { hasText: `Connected IDEL terminal to ${other.server.url}` }));
      await run("read.file name=other.txt");
      await visible(results.filter({ hasText: "from the other server" }));
      assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(other.server.authToken));

      await page.click("#connect-open");
      await page.click("#connect-reset");
      await visible(page.locator("#connect-status", { hasText: "Using local IDEL server." }));
      await page.keyboard.press("Escape");
      await writeFile(join(cwd, "own.txt"), "from its own server");
      await run("read.file name=own.txt");
      await visible(results.filter({ hasText: "from its own server" }));
      assert.notEqual(server.url, other.server.url);
    } finally {
      await other.close();
    }
  });

  check("shows what it learned from a program", {
    server: {
      learn: async ({ cli, write }) => {
        if (cli === "gone") throw new Error("gone is not installed");
        return {
          cli,
          accepted: 1,
          rejected: 1,
          commands: [
            { id: "show.tool", accepted: true, risk: "LOW", summary: "Shows the tool" },
            { id: "break.tool", accepted: false, errors: ["unsafe id"], verification: { failures: ["no example"] } },
          ],
          ...(write ? { path: "/custom/tool" } : {}),
        };
      },
    },
  }, async ({ page, run, problems }) => {
    const shown = (text) => visible(page.locator(".line", { hasText: text }).last());
    await run("learn tool");
    await shown("Learned tool (1 accepted, 1 rejected)");
    await shown("✓ show.tool [LOW] Shows the tool");
    await shown("✗ break.tool unsafe id");
    await shown("· no example");
    await shown("Preview only. Re-run with --write to save 1 command(s).");
    await run("learn.cli cli=tool write=true");
    await shown("wrote and loaded 1 learned command(s) from /custom/tool");
    await run("learn gone");
    await shown("Learn error: gone is not installed");
    // The browser itself reports the refused request.
    assert.equal(problems.splice(0).filter((problem) => !problem.includes("/api/learn")).length, 0);
  });

  check("explains commands that lack a value", {}, async ({ page, run }) => {
    for (const [command, reply] of [["learn.cli", "Usage: learn <cli>"], ["ask.ai", "Usage: ask.ai"], ["open.editor", "open.editor requires"], ["run.workflow name=gone", "No workflow named gone."]]) {
      await run(command);
      await visible(page.locator(".line.err", { hasText: reply }));
    }
  });

  check("fits a phone", { context: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } }, async ({ page, run, results, input }) => {
    await run("show.path");
    await results.waitFor();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `page is ${overflow}px too wide`);
    await input.fill("mkdir docs");
    const ghost = page.locator("#ghost-rest", { hasText: "create.folder" });
    // Firefox on a computer has no taps.
    if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await ghost.tap();
    else await ghost.click();
    assert.equal(await input.inputValue(), "create.folder name=docs");
  });
});

describe("Ask AI", { concurrency: 4 }, () => {
  const asking = (events) => ({ async *ask(_intent, approve) { yield* events(approve); } });

  check("renders the answer as text, never as markup", {
    agent: asking(async function* () {
      yield { type: "text", text: "Use **bold** and `code`.\n\n<img src=x onerror=\"window.injected=1\">\n\n[bad](javascript:alert(1)) [good](https://example.com/)" };
      yield { type: "done", stopReason: "end_turn", text: "" };
    }),
  }, async ({ page, run }) => {
    await page.click("#mode-ask");
    await run("how?");
    const answer = page.locator(".markdown-line").last();
    await visible(answer.locator("strong", { hasText: "bold" }));
    assert.equal(await answer.locator("img").count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.deepEqual(await answer.locator("a").evaluateAll((links) => links.map((link) => link.href)), ["https://example.com/"]);
  });

  for (const [button, expected] of [["Approve", true], ["Decline", false]]) {
    check(`waits for a person before a real run: ${button}`, {
      agent: asking(async function* (approve) {
        const approved = await approve({ command: "create.file name=x.txt", outcome: undefined });
        yield { type: "text", text: `approved=${approved}` };
        yield { type: "done", stopReason: "end_turn", text: "" };
      }),
    }, async ({ page, run }) => {
      await page.click("#mode-ask");
      await run("make a file");
      const card = page.locator(".approval");
      await visible(card);
      assert.equal(await page.locator(".markdown-line").count(), 0);
      await card.getByRole("button", { name: button, exact: true }).click();
      await visible(page.locator(".markdown-line", { hasText: `approved=${expected}` }));
    });
  }

  for (const ask of ["button", "question mark"]) {
    check(`types the next command from AI without running it: ${ask}`, {
      agent: {
        ...asking(async function* () {}),
        suggest: async ({ recent }) => [`read.file name=${recent.at(-1).command.split("name=")[1]}`, "remove.file name=x.txt", "list.folder"],
      },
    }, async ({ page, run, input, results }) => {
      await run("create.file name=x.txt");
      await results.waitFor();
      if (ask === "button") await page.click("#ask-next");
      else await run("?");
      await page.waitForFunction(() => document.getElementById("input").value === "read.file name=x.txt");
      assert.deepEqual(await page.locator("#completions li").allTextContents(), ["read.file name=x.txt", "list.folder"]);
      await input.press("ArrowDown");
      await input.press("ArrowDown");
      await input.press("Tab");
      assert.equal(await input.inputValue(), "list.folder");
      assert.equal(await results.count(), 1);
    });
  }

  check("explains setup when no provider is configured", {}, async ({ page }) => {
    await page.click("#mode-ask");
    await visible(page.locator("#claude-setup-dialog"));
    assert.equal(await page.locator("#mode-idel").evaluate((node) => node.classList.contains("active")), true);
  });
});

describe("native shell", { skip: process.platform === "win32" && "needs a POSIX shell" }, () => {
  const showing = (page, text) => page.waitForFunction((wanted) => document.querySelector(".term-output:not([hidden]) .xterm-rows")?.textContent.includes(wanted), text);

  check("runs in a tab when enabled", { native: true }, async ({ page }) => {
    await page.click("#new-native-terminal");
    const screen = page.locator(".xterm-screen");
    await screen.waitFor();
    await screen.click();
    await page.keyboard.type("echo $((40+2))\n");
    await page.waitForFunction(() => document.querySelector(".xterm-rows")?.textContent.includes("$((40+2))42"));
  });

  check("asks before a paste could run something", { native: true }, async ({ page }) => {
    await page.click("#new-native-terminal");
    await page.locator(".native-status-pill.running").waitFor();
    // The key for pasting differs by system, and xterm.js sends Ctrl+V to the shell.
    const paste = (pasted) => page.locator(".xterm-helper-textarea").evaluate((field, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      // Firefox takes the text from `data`.
      const event = { clipboardData, data: text, dataType: "text/plain", bubbles: true, cancelable: true };
      field.dispatchEvent(new ClipboardEvent("paste", event));
    }, pasted);
    for (const choice of ["cancel", "run"]) {
      await paste("echo $((20+1))\necho $((20+2))\n");
      await page.waitForFunction(() => document.getElementById("paste-confirm-preview")?.textContent.startsWith("echo $((20+1))\necho"));
      assert.ok(!(await page.locator(".xterm-rows").textContent()).includes("echo"));
      await page.click(`#paste-confirm-${choice}`);
      await hidden(page.locator("#paste-confirm-dialog"));
    }
    await page.keyboard.press("Enter");
    await showing(page, "22");
    await paste("echo $((30+3))");
    await page.keyboard.press("Enter");
    await showing(page, "$((30+3))33");
    assert.equal(await page.locator("#paste-confirm-dialog:visible").count(), 0);
  });

  check("shows one tab at a time", { native: true, files: { "note.txt": "one\n", "more.txt": "two\n" } }, async ({ page, run, input }) => {
    await run("open.editor file=note.txt");
    const editor = page.locator("textarea:not(#input)").first();
    await visible(editor);
    await page.click("#new-native-terminal");
    await visible(page.locator(".native-status-pill.running"));
    await hidden(editor);
    await page.getByRole("tab", { name: "Terminal 1" }).click();
    await visible(input);
    await hidden(editor);
    await hidden(page.locator(".native-status-pill"));
    await run("open.editor file=more.txt");
    await page.waitForFunction(() => [...document.querySelectorAll("textarea:not(#input)")].some((field) => field.offsetParent && field.value === "two\n"));
    const selected = page.getByRole("tab", { selected: true });
    assert.match(await selected.textContent(), /more\.txt/);
    await hidden(input);
    await selected.press("ArrowRight");
    assert.match(await selected.textContent(), /Terminal 1/);
    await visible(input);
  });

  check("finds its shell again after a reload", { native: true }, async ({ page }) => {
    const type = async (text) => {
      await page.locator(".term-output:not([hidden]) .xterm-screen").click();
      await page.keyboard.type(text);
    };
    await page.click("#new-native-terminal");
    await visible(page.locator(".native-status-pill.running"));
    await type("KEPT=$((40+2)); echo set-$KEPT\n");
    await showing(page, "set-42");
    await page.reload();
    await visible(page.locator("#input"));
    await page.click("#actions-menu-open");
    await page.click("#native-sessions-open");
    const listed = page.locator("#native-sessions-list > *");
    await visible(listed.filter({ hasText: "server" }));
    await listed.getByRole("button", { name: "Attach", exact: true }).click();
    await visible(page.locator(".native-status-pill.running"));
    await type("echo kept-$KEPT\n");
    await showing(page, "kept-42");
  });

  check("restarts, lists and ends shells", { native: true }, async ({ page }) => {
    await page.click("#new-native-terminal");
    const facts = page.locator(".native-toolbar-meta");
    const running = page.locator(".native-status-pill.running");
    await running.waitFor();
    const first = /pid \d+/.exec(await facts.textContent())[0];
    await page.getByRole("button", { name: "Restart", exact: true }).click();
    await page.waitForFunction((old) => {
      const now = document.querySelector(".native-toolbar-meta").textContent;
      return now.includes("pid") && !now.includes(old);
    }, first);
    await running.waitFor();
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    const listed = page.locator("#native-sessions-list > *");
    await visible(listed.filter({ hasText: "open tab" }));
    assert.equal(await listed.count(), 1);
    await listed.getByRole("button", { name: "Close", exact: true }).click();
    await visible(page.locator("#native-sessions-empty", { hasText: "No running" }));
    await page.keyboard.press("Escape");
    await page.locator(".native-status-pill.exited").waitFor();
    await page.locator(".tab-close").last().click();
    await visible(page.locator("#input"));
    assert.equal(await page.getByRole("tab").count(), 1);

    const question = page.locator("#question-dialog");
    const ended = page.locator(".native-status-pill.exited:visible");
    await page.click("#new-native-terminal");
    await page.locator(".native-status-pill.running:visible").waitFor();
    await page.getByRole("button", { name: "Kill", exact: true }).click();
    await page.click("#question-no");
    await hidden(question);
    await visible(page.locator(".native-status-pill.running:visible"));
    await page.getByRole("button", { name: "Kill", exact: true }).click();
    await page.click("#question-yes");
    await ended.waitFor();
    await page.getByRole("button", { name: "Restart", exact: true }).click();
    await page.locator(".native-status-pill.running:visible").waitFor();
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await visible(listed.filter({ hasText: "open tab" }));
    await page.click("#native-sessions-close-all");
    await visible(question.getByRole("heading", { name: "Close 1 native shell session(s)?" }));
    await page.keyboard.press("Escape");
    await hidden(question);
    await visible(page.locator("#native-sessions-dialog"));
    await page.click("#native-sessions-close-all");
    await page.click("#question-yes");
    await visible(page.locator("#native-sessions-empty", { hasText: "No running" }));
  });
});
