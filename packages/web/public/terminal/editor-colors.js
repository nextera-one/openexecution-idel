// The colored text behind the field of the file editor.

import { highlightLines } from "../text/highlight.js";

/** The lines each element shows, as text to compare. */
const shown = new WeakMap();

/** Show a text in an element, and redraw only the lines that changed since the last time. */
export function drawEditorText(element, text, language) {
  const lines = highlightLines(text, language);
  const next = lines.map((pieces) => JSON.stringify(pieces));
  const last = shown.get(element) ?? [];
  let from = 0;
  while (from < next.length && from < last.length && next[from] === last[from]) from++;
  let kept = 0;
  while (kept < next.length - from && kept < last.length - from && next.at(-1 - kept) === last.at(-1 - kept)) kept++;
  for (let gone = last.length - kept - from; gone > 0; gone--) element.children[from].remove();
  const added = document.createDocumentFragment();
  for (const pieces of lines.slice(from, lines.length - kept)) added.append(lineOf(pieces));
  element.insertBefore(added, element.children[from] ?? null);
  shown.set(element, next);
}

function lineOf(pieces) {
  const line = document.createElement("div");
  for (const { text, cls } of pieces) {
    if (cls) {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      line.append(span);
    } else line.append(text);
  }
  // An empty line is as tall as any other.
  line.append("\n");
  return line;
}
