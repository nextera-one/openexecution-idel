// The script side of the Javelle screens: only what their Java cannot do itself.
//
// A page that imports one.nextera.idel.components.npm.text.TextApi and calls it
// calls the object of that name here. Lambdas arrive as functions that redraw
// the component they came from.

import {
  apiUrl,
  authorizedRequestOptions,
  readBootstrapApiToken,
  readServerEvents,
} from "@openexecution/web/public/api-client.js";
import * as commandLine from "@openexecution/web/public/text/command-line.js";
import { highlightPieces, languageForPath } from "@openexecution/web/public/text/highlight.js";
import { markdownBlocks } from "@openexecution/web/public/text/markdown.js";

globalThis.TextApi = { ...commandLine, highlightPieces, languageForPath, markdownBlocks };

const byId = (id) => document.getElementById(id);
/** After the redraw that follows every Java method. */
const later = (action) => requestAnimationFrame(action);

globalThis.PageApi = {
  hold: (event) => event.preventDefault(),
  /** Keys pressed anywhere, before the element that has the focus gets them. */
  onKey: (then) => addEventListener("keydown", then, { capture: true }),
  onLeave: (ask) => addEventListener("beforeunload", (event) => ask() && event.preventDefault()),
  bodyClasses: (names) => { document.body.className = names; },
  focus: (id) => later(() => byId(id)?.focus()),
  toEnd: (id) => later(() => byId(id)?.scrollTo(0, byId(id).scrollHeight)),
  toChild: (id, index) => later(() => byId(id)?.children[index]?.scrollIntoView({ block: "nearest" })),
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
  copy: (text, then) => navigator.clipboard.writeText(text).then(() => then(true), () => then(false)),
};

let server = { base: "", token: readBootstrapApiToken() };

function send(method, path, body) {
  const options = body ? { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { method };
  return fetch(apiUrl(server.base, path), authorizedRequestOptions(path, server.token, options));
}

globalThis.ServerApi = {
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
