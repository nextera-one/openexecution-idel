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
import { drawEditorText } from "@openexecution/web/public/terminal/editor-colors.js";
import { applyTerminalEffect } from "@openexecution/web/public/terminal/effects.js";
import { openShellScreen } from "@openexecution/web/public/terminal/shell-screen.js";
import { copyImage, downloadImage, drawTextImage, linesOfTerminal } from "@openexecution/web/public/terminal/text-image.js";
import * as approvalRules from "@openexecution/web/public/text/approval-rules.js";
import * as askContext from "@openexecution/web/public/text/ask-context.js";
import * as commandLine from "@openexecution/web/public/text/command-line.js";
import * as dictionary from "@openexecution/web/public/text/dictionary.js";
import * as find from "@openexecution/web/public/text/find.js";
import * as highlight from "@openexecution/web/public/text/highlight.js";
import { markdownBlocks } from "@openexecution/web/public/text/markdown.js";
import * as paste from "@openexecution/web/public/text/paste.js";
import * as platform from "@openexecution/web/public/text/platform.js";
import * as providers from "@openexecution/web/public/text/providers.js";
import * as redact from "@openexecution/web/public/text/redact.js";
import * as search from "@openexecution/web/public/text/search.js";
import * as workflows from "@openexecution/web/public/text/workflows.js";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";

globalThis.TextApi = {
  ...approvalRules, ...askContext, ...commandLine, ...dictionary, ...find, ...highlight, ...paste, ...platform, ...providers, ...redact, ...search,
  ...workflows, markdownBlocks,
};

/** Javelle leaves an id that Java computes on the element around a field. */
const byId = (id) => {
  const found = document.getElementById(id);
  return found?.matches(".j-field") ? found.querySelector("input, textarea, select") : found;
};
/** After the redraw that follows every Java method, but before the next key. */
const later = queueMicrotask;
/** Whether an element may take the focus: one outside the topmost open dialog may not. */
const reachable = (element) => {
  const dialog = [...document.querySelectorAll("j-dialog")].at(-1);
  return element && (!dialog || dialog.contains(element));
};

/** The colors of code, for a place that the stylesheet of the page does not reach. */
function codeColors() {
  const sheet = new CSSStyleSheet();
  for (const kind of ["comment", "string", "key", "keyword", "number", "punct", "tag", "entity"]) {
    sheet.insertRule(`.tok-${kind} { color: var(--tok-${kind}); }`);
  }
  return sheet;
}

let question;
let showQuestion;

globalThis.PageApi = {
  hold: (event) => event.preventDefault(),
  /** Keys pressed anywhere, before the element that has the focus gets them. */
  onKey: (then) => addEventListener("keydown", then, { capture: true }),
  onLeave: (then) => addEventListener("beforeunload", then),
  onClipboard(then) {
    for (const type of ["copy", "paste"]) addEventListener(type, then, { capture: true });
  },
  /** Whether an event happened within an element that the selector describes. */
  isIn: (event, selector) => Boolean((event.target instanceof Element ? event.target : event.target?.parentElement)?.closest(selector)),
  /** Dress the page in these classes. Those of the framework stay. */
  look(names, effect) {
    const own = [...document.body.classList].filter((name) => /^jv?-/.test(name));
    document.body.className = ["terminal-page", names, ...own].join(" ");
    applyTerminalEffect(effect);
    later(() => screens.forEach((screen) => screen.restyle()));
  },
  /** Javelle 1.0.3 starts a part again, outside the page, when its tab closes. */
  isDrawn: (id) => byId(id) !== null,
  /** Calls back once a field of a new part has been drawn. */
  whenDrawn(id, then) {
    if (byId(id)) then();
    else requestAnimationFrame(() => globalThis.PageApi.whenDrawn(id, then));
  },
  focus: (id) => later(() => reachable(byId(id)) && byId(id).focus()),
  select: (id) => later(() => { byId(id)?.focus(); byId(id)?.select(); }),
  /** Keep the end of a terminal in view as lines are added to its blocks. The welcome card is not a line. */
  followEnd(id) {
    const list = byId(id);
    new MutationObserver((changes) => {
      if (list.querySelector(".line") && changes.some(({ target }) => target.matches(".row-block"))) later(() => list.scrollTo(0, list.scrollHeight));
    }).observe(list, { childList: true, subtree: true });
  },
  toMiddle: (id) => later(() => byId(id)?.scrollIntoView({ block: "center" })),
  toChild: (id, index) => later(() => byId(id)?.children[index]?.scrollIntoView({ block: "nearest" })),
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
  selectionEnd: (id) => byId(id).selectionEnd,
  setText(id, value, start = value.length, end = start) {
    byId(id).value = value;
    byId(id).setSelectionRange(start, end);
  },
  /** Select a part of a long text and bring its line to the middle. */
  showPart(id, start, end) {
    const field = byId(id);
    field.focus();
    field.setSelectionRange(start, end);
    const row = field.value.slice(0, start).split("\n").length - 1;
    field.scrollTop = Math.max(0, row * (Number.parseFloat(getComputedStyle(field).lineHeight) || 20) - field.clientHeight / 2);
  },
  /**
   * Show a text in colors. Only the lines that changed are drawn again.
   * They are in a shadow root because Javelle visits every element of a part
   * whenever it redraws it, and a long file has tens of thousands.
   */
  drawCode(id, text, language) {
    const host = byId(id);
    if (!host.shadowRoot) host.attachShadow({ mode: "open" }).adoptedStyleSheets = [codeColors()];
    drawEditorText(host.shadowRoot, text, language);
  },
  /** Keep one element scrolled to the same place as another. */
  scrollWith: (id, leader) => byId(leader).addEventListener("scroll", () => byId(id).scrollTo(byId(leader).scrollLeft, byId(leader).scrollTop)),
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
  /**
   * Ask { title, text, yes } in panels/Question.jvl, because the desktop app has no
   * prompt() and VS Code panels no confirm(). With a `value` there is a field to change
   * it in. `then` gets the text of the field, and is not called after a no.
   */
  ask(details, then) {
    question = { answered: then, from: document.activeElement };
    showQuestion(details);
  },
  onAsk: (show) => { showQuestion = show; },
  answer(text) {
    const { answered, from } = question;
    later(() => from?.focus());
    if (text !== null) answered(text);
  },
  /** What the browser has saved. Javelle 1.0.3 has a function for it that forgets the fallback. */
  saved: (key, fallback) => localStorage.getItem(key) ?? fallback,
  copy: (text, then) => navigator.clipboard.writeText(text).then(() => then(true), () => then(false)),
};

/** The screens of the native shells, by the id of their tab. */
const screens = new Map();

globalThis.ShellApi = {
  open: (tab, host, onData, onPaste, onResize) => screens.set(tab, openShellScreen(byId(host), { Terminal, FitAddon, onData, onPaste, onResize })),
  notice: (tab, text) => screens.get(tab)?.notice(text),
  paste: (tab, text) => screens.get(tab)?.paste(text),
  focus: (tab) => later(() => reachable(byId(tab)) && screens.get(tab)?.focus()),
  size: (tab) => screens.get(tab).size(),
  /** What is selected, or else what is in view. */
  text: (tab) => screens.get(tab).selection().trim() ? screens.get(tab).selection() : screens.get(tab).text("visible"),
  /** Show what a shell prints. Its other events go to onEvent, as those of ServerApi.stream do. */
  follow: (tab, path, onEvent) => globalThis.ServerApi.stream(path, null, (event, data) => {
    if (event === "data") screens.get(tab)?.write(data.data);
    else onEvent(event, data);
  }),
  close(tab) {
    screens.get(tab)?.dispose();
    screens.delete(tab);
  },
};

globalThis.ImageApi = {
  /** The text of a tab: scope "visible" or "full". */
  textOf: (tab, scope) => screens.get(tab)?.text(scope) ?? linesOfTerminal(byId(`${tab}-panel`), scope),
  save: (tab, text, scope) => downloadImage(drawTextImage(byId(`${tab}-panel`), text, scope), scope),
  /** Saves the image instead where it cannot be copied: then(false). */
  copy(tab, text, scope, then) {
    const canvas = drawTextImage(byId(`${tab}-panel`), text, scope);
    copyImage(canvas).then(() => then(true), () => {
      downloadImage(canvas, scope);
      then(false);
    });
  },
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
  /** Calls onEvent(name, data) for each event of the reply, then once with "closed". No body makes it a GET. */
  async stream(path, body, onEvent) {
    try {
      const reply = await send(body ? "POST" : "GET", path, body);
      if (reply.ok) await readServerEvents(reply.body, onEvent);
      else onEvent("error", { error: `HTTP ${reply.status}: ${await reply.text()}` });
    } catch (error) {
      onEvent("error", { error: error.message });
    }
    onEvent("closed", {});
  },
};
