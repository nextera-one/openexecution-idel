// Safe Markdown for AI answers: builds DOM nodes and never parses HTML.

import { copyLineText } from "./clipboard.js";
import { highlightCode } from "./highlight.js";

export function renderMarkdown(container, markdown) {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }

    const fence = lines[i].match(/^\s*(```+|~~~+)\s*([A-Za-z0-9_+.-]*)\s*$/);
    if (fence) {
      const marker = fence[1][0];
      const fenceLength = fence[1].length;
      const language = fence[2] || "";
      const codeLines = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s*${escapeRegExp(marker.repeat(fenceLength))}\\s*$`).test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      container.appendChild(markdownCodeBlock(codeLines.join("\n"), language));
      continue;
    }

    const heading = lines[i].match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const el = document.createElement(`h${heading[1].length}`);
      appendInlineMarkdown(el, heading[2].replace(/\s+#+\s*$/, ""));
      container.appendChild(el);
      i++;
      continue;
    }

    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(lines[i])) {
      container.appendChild(document.createElement("hr"));
      i++;
      continue;
    }

    if (isMarkdownTableStart(lines, i)) {
      const table = document.createElement("table");
      const thead = document.createElement("thead");
      const headerRow = document.createElement("tr");
      for (const cell of splitMarkdownTableRow(lines[i])) {
        const th = document.createElement("th");
        appendInlineMarkdown(th, cell.trim());
        headerRow.appendChild(th);
      }
      thead.appendChild(headerRow);
      table.appendChild(thead);
      i += 2;
      const tbody = document.createElement("tbody");
      while (i < lines.length && /^\s*\|?.+\|.+\|?\s*$/.test(lines[i])) {
        const tr = document.createElement("tr");
        for (const cell of splitMarkdownTableRow(lines[i])) {
          const td = document.createElement("td");
          appendInlineMarkdown(td, cell.trim());
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
        i++;
      }
      table.appendChild(tbody);
      container.appendChild(table);
      continue;
    }

    if (/^\s{0,3}>\s?/.test(lines[i])) {
      const quote = document.createElement("blockquote");
      const quoteLines = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
        i++;
      }
      renderMarkdown(quote, quoteLines.join("\n"));
      container.appendChild(quote);
      continue;
    }

    const listKind = markdownListKind(lines[i]);
    if (listKind) {
      const list = document.createElement(listKind === "ordered" ? "ol" : "ul");
      while (i < lines.length && markdownListKind(lines[i]) === listKind) {
        const itemText = lines[i].replace(/^\s*(?:[-*+]|(?:\d+)[.)])\s+/, "");
        const li = document.createElement("li");
        appendMarkdownListItem(li, itemText);
        list.appendChild(li);
        i++;
      }
      container.appendChild(list);
      continue;
    }

    const paragraph = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```+|~~~+)/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s{0,3}>/.test(lines[i]) &&
      !markdownListKind(lines[i]) &&
      !isMarkdownTableStart(lines, i) &&
      !/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(lines[i])
    ) {
      paragraph.push(lines[i]);
      i++;
    }
    const p = document.createElement("p");
    appendInlineMarkdown(p, paragraph.join(" "));
    container.appendChild(p);
  }
}

function markdownCodeBlock(code, language) {
  const wrap = document.createElement("div");
  wrap.className = "md-code-wrap";
  const pre = document.createElement("pre");
  const codeEl = document.createElement("code");
  const normalized = normalizeMarkdownLanguage(language);
  codeEl.className = normalized ? `language-${normalized}` : "";
  codeEl.innerHTML = highlightCode(code, normalized || "text");
  pre.appendChild(codeEl);
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "line-action md-code-copy";
  copy.textContent = "Copy";
  copy.title = "Copy code";
  copy.addEventListener("click", () => void copyLineText(code, copy));
  wrap.append(pre, copy);
  return wrap;
}

function appendMarkdownListItem(parent, text) {
  const task = text.match(/^\[([ xX])]\s+(.*)$/);
  if (task) {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.disabled = true;
    checkbox.checked = task[1].toLowerCase() === "x";
    parent.appendChild(checkbox);
    appendInlineMarkdown(parent, task[2]);
    return;
  }
  appendInlineMarkdown(parent, text);
}

function appendInlineMarkdown(parent, text) {
  const value = String(text ?? "");
  let i = 0;
  while (i < value.length) {
    const codeStart = value.indexOf("`", i);
    const linkStart = value.indexOf("[", i);
    const strongStart = firstInlineIndex(value, ["**", "__"], i);
    const emStart = firstInlineIndex(value, ["*", "_"], i);
    const next = [codeStart, linkStart, strongStart, emStart].filter((n) => n >= 0).sort((a, b) => a - b)[0] ?? -1;
    if (next < 0) {
      parent.appendChild(document.createTextNode(value.slice(i)));
      break;
    }
    if (next > i) parent.appendChild(document.createTextNode(value.slice(i, next)));

    if (value[next] === "`") {
      const end = value.indexOf("`", next + 1);
      if (end < 0) {
        parent.appendChild(document.createTextNode(value.slice(next)));
        break;
      }
      const code = document.createElement("code");
      code.textContent = value.slice(next + 1, end);
      parent.appendChild(code);
      i = end + 1;
      continue;
    }

    if (value[next] === "[") {
      const close = value.indexOf("](", next);
      const end = close >= 0 ? value.indexOf(")", close + 2) : -1;
      if (close < 0 || end < 0) {
        parent.appendChild(document.createTextNode(value[next]));
        i = next + 1;
        continue;
      }
      const href = safeMarkdownHref(value.slice(close + 2, end).trim());
      if (!href) {
        parent.appendChild(document.createTextNode(value.slice(next, end + 1)));
        i = end + 1;
        continue;
      }
      const a = document.createElement("a");
      a.href = href;
      a.target = "_blank";
      a.rel = "noreferrer noopener";
      appendInlineMarkdown(a, value.slice(next + 1, close));
      parent.appendChild(a);
      i = end + 1;
      continue;
    }

    const marker = value.startsWith("**", next) || value.startsWith("__", next) ? value.slice(next, next + 2) : value[next];
    const end = value.indexOf(marker, next + marker.length);
    if (end < 0) {
      parent.appendChild(document.createTextNode(marker));
      i = next + marker.length;
      continue;
    }
    const el = document.createElement(marker.length === 2 ? "strong" : "em");
    appendInlineMarkdown(el, value.slice(next + marker.length, end));
    parent.appendChild(el);
    i = end + marker.length;
  }
}

function firstInlineIndex(value, markers, from) {
  return markers
    .map((marker) => value.indexOf(marker, from))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0] ?? -1;
}

function markdownListKind(lineText) {
  if (/^\s*(?:\d+)[.)]\s+/.test(lineText)) return "ordered";
  if (/^\s*[-*+]\s+/.test(lineText)) return "unordered";
  return "";
}

function isMarkdownTableStart(lines, index) {
  if (index + 1 >= lines.length) return false;
  return /^\s*\|?.+\|.+\|?\s*$/.test(lines[index]) &&
    /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1]);
}

function splitMarkdownTableRow(lineText) {
  return lineText.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
}

function normalizeMarkdownLanguage(language) {
  const lang = String(language ?? "").trim().toLowerCase();
  if (lang === "js" || lang === "javascript" || lang === "mjs" || lang === "cjs") return "javascript";
  if (lang === "ts" || lang === "typescript" || lang === "tsx") return "typescript";
  if (lang === "sh" || lang === "bash" || lang === "zsh" || lang === "shell") return "shell";
  if (lang === "md" || lang === "markdown") return "markdown";
  if (lang === "yml" || lang === "yaml") return "yaml";
  if (["json", "html", "css"].includes(lang)) return lang;
  return "";
}

function safeMarkdownHref(href) {
  const value = String(href ?? "").trim();
  if (/^(https?:|mailto:)/i.test(value)) return value;
  if (/^(#|\/(?!\/)|\.\/|\.\.\/)/.test(value)) return value;
  return "";
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
