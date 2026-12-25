// Draws Markdown blocks. Text goes in as text, never as HTML.

import { markdownBlocks } from "../text/markdown.js";
import { copyLineText } from "./clipboard.js";

export function renderMarkdown(container, markdown) {
  const quotes = [container];
  for (const block of markdownBlocks(markdown)) {
    while (quotes.length > block.quote + 1) quotes.pop();
    while (quotes.length < block.quote + 1) quotes.push(quotes.at(-1).appendChild(document.createElement("blockquote")));
    quotes.at(-1).appendChild(drawBlock(block));
  }
}

function drawBlock(block) {
  switch (block.kind) {
    case "code":
      return codeBlock(block);
    case "heading":
      return withSpans(`h${block.level}`, block.spans);
    case "rule":
      return document.createElement("hr");
    case "table":
      return table(block);
    case "list": {
      const list = document.createElement(block.ordered ? "ol" : "ul");
      for (const item of block.items) list.appendChild(listItem(item));
      return list;
    }
    default:
      return withSpans("p", block.spans);
  }
}

function listItem(item) {
  const li = document.createElement("li");
  if (item.task) {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.disabled = true;
    checkbox.checked = item.checked;
    li.appendChild(checkbox);
  }
  appendSpans(li, item.spans);
  return li;
}

function table(block) {
  const row = (tag, cells) => {
    const tr = document.createElement("tr");
    for (const cell of cells) tr.appendChild(withSpans(tag, cell.spans));
    return tr;
  };
  const el = document.createElement("table");
  el.appendChild(document.createElement("thead")).appendChild(row("th", block.head));
  const body = el.appendChild(document.createElement("tbody"));
  for (const { cells } of block.rows) body.appendChild(row("td", cells));
  return el;
}

function codeBlock({ language, text, pieces }) {
  const wrap = document.createElement("div");
  wrap.className = "md-code-wrap";
  const code = document.createElement("code");
  code.className = language ? `language-${language}` : "";
  drawPieces(code, pieces);
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "line-action md-code-copy";
  copy.textContent = "Copy";
  copy.title = "Copy code";
  copy.addEventListener("click", () => void copyLineText(text, copy));
  wrap.append(document.createElement("pre"), copy);
  wrap.firstChild.appendChild(code);
  return wrap;
}

/** Replace an element's content with highlighted code. */
export function drawPieces(el, pieces) {
  el.replaceChildren(...pieces.map(({ text, cls }) => {
    if (!cls) return document.createTextNode(text);
    const span = document.createElement("span");
    span.className = cls;
    span.textContent = text;
    return span;
  }));
}

function withSpans(tag, spans) {
  const el = document.createElement(tag);
  appendSpans(el, spans);
  return el;
}

function appendSpans(parent, spans) {
  for (const { href, runs } of spans) {
    let target = parent;
    if (href) {
      target = parent.appendChild(document.createElement("a"));
      target.href = href;
      target.target = "_blank";
      target.rel = "noreferrer noopener";
    }
    for (const run of runs) target.appendChild(drawRun(run));
  }
}

function drawRun({ text, strong, em, code }) {
  let node = document.createTextNode(text);
  for (const tag of [code && "code", em && "em", strong && "strong"]) {
    if (!tag) continue;
    const outer = document.createElement(tag);
    outer.appendChild(node);
    node = outer;
  }
  return node;
}
