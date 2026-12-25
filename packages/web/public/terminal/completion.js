// The completion list under the input box.

import { apiFetch } from "./api.js";
import { completeLine, idelPromptPrefix } from "../text/command-line.js";
import { completionsEl, input } from "./dom.js";
import { currentInputSegment, resizeCommandInput } from "./input.js";
import { shared } from "./state.js";
import { activeTab } from "./tabs.js";

let completeTimer;
let completeSeq = 0;
/** The list holds whole lines to type instead of endings for the current word. */
let wholeLines = false;
const COMPLETION_LIMIT = 30;
/** Whether the list for the line as it is now is still on its way. */
let awaited = false;
let onAnswer = null;

export async function updateCompletions() {
  if (activeTab()?.type !== "terminal") return hideCompletions();
  const context = currentCompletionContext();
  if (!context) return hideCompletions();
  const value = context.value;
  if (!value.trim() && !context.allowEmpty) return hideCompletions();
  clearTimeout(completeTimer);
  const seq = ++completeSeq;
  awaited = true;
  onAnswer = null;
  completeTimer = setTimeout(async () => {
    let found = [];
    try {
      const res = await apiFetch("/api/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: value }),
      });
      if (res.ok) found = await res.json();
    } catch { /* no suggestions */ }
    // The line was submitted or changed while the server was answering.
    if (seq !== completeSeq) return;
    shared.completions = found;
    wholeLines = false;
    const then = onAnswer;
    awaited = false;
    onAnswer = null;
    renderCompletions();
    then?.();
  }, 90);
}

/** Does it once the list fits the line again; false if it does already. */
export function afterAnswer(action) {
  if (awaited) onAnswer = action;
  return awaited;
}

export function showLineChoices(lines) {
  hideCompletions();
  shared.completions = lines;
  wholeLines = true;
  renderCompletions();
}

function renderCompletions() {
  if (!shared.completions.length) return hideCompletions();
  completionsEl.innerHTML = "";
  if (shared.compSel >= visibleCompletionCount()) shared.compSel = visibleCompletionCount() - 1;
  shared.completions.slice(0, COMPLETION_LIMIT).forEach((c) => {
    const li = document.createElement("li");
    li.textContent = c;
    li.addEventListener("mousedown", (e) => {
      e.preventDefault();
      applyCompletion(c);
    });
    completionsEl.appendChild(li);
  });
  completionsEl.hidden = false;
  updateCompletionSelection();
}

export function visibleCompletionCount() {
  return Math.min(shared.completions.length, COMPLETION_LIMIT);
}

export function updateCompletionSelection() {
  const items = Array.from(completionsEl.children);
  items.forEach((item, i) => {
    item.classList.toggle("sel", i === shared.compSel);
  });
  scrollSelectedCompletionIntoView();
}

function scrollSelectedCompletionIntoView() {
  if (completionsEl.hidden || shared.compSel < 0) return;
  scrollSelectedCompletionIntoViewNow();
  window.requestAnimationFrame?.(scrollSelectedCompletionIntoViewNow);
}

function scrollSelectedCompletionIntoViewNow() {
  if (completionsEl.hidden || shared.compSel < 0) return;
  const selected = completionsEl.children[shared.compSel] ?? completionsEl.querySelector("li.sel");
  if (!selected) return;
  const containerRect = completionsEl.getBoundingClientRect();
  const selectedRect = selected.getBoundingClientRect();
  const topOverflow = selectedRect.top - containerRect.top;
  const bottomOverflow = selectedRect.bottom - containerRect.bottom;

  if (topOverflow < 0) {
    completionsEl.scrollTop += topOverflow;
  } else if (bottomOverflow > 0) {
    completionsEl.scrollTop += bottomOverflow;
  }
}

export function hideCompletions() {
  clearTimeout(completeTimer);
  completeSeq += 1;
  awaited = false;
  onAnswer = null;
  completionsEl.hidden = true;
  shared.completions = [];
  shared.compSel = -1;
}

export function applyCompletion(c) {
  if (wholeLines) {
    input.value = c;
    input.setSelectionRange(c.length, c.length);
    hideCompletions();
    resizeCommandInput();
    input.focus();
    return;
  }
  // The server returns whole-token suggestions; replace the last token.
  const context = currentCompletionContext();
  if (!context) return hideCompletions();
  const { segment, prefix, value } = context;
  const start = segment.start + prefix.length;
  const completed = completeLine(value, c);
  input.value = input.value.slice(0, start) + completed + input.value.slice(segment.end);
  const cursor = start + completed.length;
  input.setSelectionRange?.(cursor, cursor);
  hideCompletions();
  resizeCommandInput();
  input.focus();
  // What can come next: the parameters of the command, say.
  void updateCompletions();
}

function currentCompletionContext() {
  const segment = currentInputSegment();
  if (shared.mode === "idel") return { segment, prefix: "", value: segment.value, allowEmpty: false };
  if (shared.mode !== "ask") return null;
  const prefixed = idelPromptSegment(segment);
  if (!prefixed) return null;
  return { ...prefixed, allowEmpty: true };
}

export function idelPromptSegment(segment) {
  const prefix = idelPromptPrefix(segment.value);
  return prefix === null ? null : { segment, prefix, value: segment.value.slice(prefix.length) };
}
