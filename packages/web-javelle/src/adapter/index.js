// The script side of the Javelle screens: only what their Java cannot do itself.
//
// A page that imports one.nextera.idel.components.npm.text.TextApi and calls it
// calls the object of that name here. Lambdas arrive as functions that redraw
// the component they came from.

import {
  apiUrl,
  authorizedRequestOptions,
  normalizeApiBase,
  readBootstrapApiToken,
  readServerEvents,
} from "@openexecution/web/public/api-client.js";
import { applyTerminalEffect } from "@openexecution/web/public/terminal/effects.js";
import * as approvalRules from "@openexecution/web/public/text/approval-rules.js";
import * as askContext from "@openexecution/web/public/text/ask-context.js";
import * as commandLine from "@openexecution/web/public/text/command-line.js";
import * as dictionary from "@openexecution/web/public/text/dictionary.js";
import * as highlight from "@openexecution/web/public/text/highlight.js";
import { markdownBlocks } from "@openexecution/web/public/text/markdown.js";
import * as platform from "@openexecution/web/public/text/platform.js";
import * as providers from "@openexecution/web/public/text/providers.js";
import * as search from "@openexecution/web/public/text/search.js";
import * as workflows from "@openexecution/web/public/text/workflows.js";

globalThis.TextApi = {
  ...approvalRules, ...askContext, ...commandLine, ...dictionary, ...highlight, ...platform, ...providers, ...search, ...workflows, markdownBlocks,
};

const byId = (id) => document.getElementById(id);
/** After the redraw that follows every Java method. */
const later = (action) => requestAnimationFrame(action);

globalThis.PageApi = {
  hold: (event) => event.preventDefault(),
  /** Keys pressed anywhere, before the element that has the focus gets them. */
  onKey: (then) => addEventListener("keydown", then, { capture: true }),
  onLeave: (ask) => addEventListener("beforeunload", (event) => ask() && event.preventDefault()),
  /** Dress the page in these classes. Those of the framework stay. */
  look(names, effect) {
    const own = [...document.body.classList].filter((name) => /^jv?-/.test(name));
    document.body.className = ["terminal-page", names, ...own].join(" ");
    applyTerminalEffect(effect);
  },
  /** Never takes the focus out of an open dialog. */
  focus: (id) => later(() => {
    const dialog = document.querySelector("j-dialog");
    if (!dialog || dialog.contains(byId(id))) byId(id)?.focus();
  }),
  select: (id) => later(() => { byId(id)?.focus(); byId(id)?.select(); }),
  /** Keep the end of a list in view as it grows. */
  followEnd(id) {
    const list = byId(id);
    new MutationObserver(() => later(() => list.scrollTo(0, list.scrollHeight))).observe(list, { childList: true });
  },
  toChild: (id, index, block = "nearest") => later(() => byId(id)?.children[index]?.scrollIntoView({ block })),
  /** Put a menu under its button, inside the window. */
  placeBelow: (menu, button) => later(() => {
    const { right, bottom } = byId(button).getBoundingClientRect();
    const widest = innerWidth - byId(menu).firstElementChild.offsetWidth - 8;
    byId(menu).style.setProperty("--header-menu-left", `${Math.max(8, Math.min(right - (innerWidth - 8 - widest), widest))}px`);
    byId(menu).style.setProperty("--header-menu-top", `${bottom + 8}px`);
    byId(menu).style.setProperty("--header-menu-max-height", `${Math.max(160, innerHeight - bottom - 16)}px`);
  }),
  text: (id) => byId(id)?.value ?? "",
  /** Whether the cursor of a field stands after its last character, and nothing is selected. */
  atEnd: (id) => document.activeElement === byId(id) && byId(id).selectionStart === byId(id).value.length,
  cursor: (id) => byId(id).selectionStart,
  setText(id, value, cursor = value.length) {
    byId(id).value = value;
    byId(id).setSelectionRange(cursor, cursor);
  },
  /** Make a field as tall as its text, up to `max` pixels. */
  fitHeight(id, max) {
    const { style, value } = byId(id);
    style.height = "auto";
    const needed = byId(id).scrollHeight;
    style.height = `${Math.max(value === "" ? 0 : Math.min(needed, max), 22)}px`;
    style.overflowY = needed > max ? "auto" : "hidden";
  },
  isWider: (id, other, margin) => byId(id).offsetWidth > byId(other).clientWidth - margin,
  isNarrow: () => innerWidth <= 520,
  confirm: (question) => confirm(question),
  copy: (text, then) => navigator.clipboard.writeText(text).then(() => then(true), () => then(false)),
};

/** What the desktop app adds to the page. */
globalThis.DesktopApi = {
  present: () => typeof globalThis.idelDesktop?.chooseWorkspace === "function",
  chooseWorkspace: (then) => globalThis.idelDesktop.chooseWorkspace().then(() => then(true), () => then(false)),
};

/** No base is the server this page came from. */
let server = { base: "", token: readBootstrapApiToken() };
const home = server;

function send(method, path, body) {
  const options = body ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { method };
  return fetch(apiUrl(server.base, path), authorizedRequestOptions(path, server.token, options));
}

globalThis.ServerApi = {
  /** The address in its usual form, "" for none, or null if it is not one. */
  normalize: normalizeApiBase,
  current: () => server,
  use: (base, token) => { server = base ? { base, token } : home; },
  /** Calls then(status, data). Status 0 means that the server did not answer. */
  async call(method, path, body, then) {
    let status = 0;
    let data = {};
    try {
      const reply = await send(method, path, body);
      status = reply.status;
      data = await reply.json().catch(() => ({}));
    } catch (error) {
      data = { error: error.message };
    }
    then(status, data);
  },
  /** Calls onEvent(name, data) for each event of the reply, then once with "closed". */
  async stream(path, body, onEvent) {
    try {
      const reply = await send("POST", path, body);
      if (reply.ok) await readServerEvents(reply.body, onEvent);
      else onEvent("error", { error: `HTTP ${reply.status}: ${await reply.text()}` });
    } catch (error) {
      onEvent("error", { error: error.message });
    }
    onEvent("closed", {});
  },
};
