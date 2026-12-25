// Markdown from AI answers, read into blocks to show. Nothing here makes HTML:
// whoever draws the blocks puts the text in as text.
//
// A block has a `kind` and a `quote` depth (0 outside a quote):
//   paragraph  { spans }
//   heading    { level, spans }
//   rule       {}
//   code       { language, text, pieces }
//   list       { ordered, items: [{ task, checked, spans }] }
//   table      { head: [{ spans }], rows: [{ cells: [{ spans }] }] }
// A span is one link or a stretch outside links: { href, runs }, with
// runs of { text, strong, em, code }.

import { highlightPieces } from "./highlight.js";

export function markdownBlocks(markdown) {
  return readBlocks(String(markdown ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n"), 0);
}

function readBlocks(lines, quote) {
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }

    const fence = lines[i].match(/^\s*(```+(?=[^`]*$)|~~~+)\s*([A-Za-z0-9_+.-]*)/);
    if (fence) {
      const closing = new RegExp(`^\\s*${escapeRegExp(fence[1])}\\s*$`);
      const codeLines = [];
      i++;
      while (i < lines.length && !closing.test(lines[i])) codeLines.push(lines[i++]);
      if (i < lines.length) i++;
      const text = codeLines.join("\n");
      const language = markdownLanguage(fence[2]);
      blocks.push({ kind: "code", quote, language, text, pieces: highlightPieces(text, language || "text") });
      continue;
    }

    const heading = lines[i].match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      blocks.push({ kind: "heading", quote, level: heading[1].length, spans: inlineSpans(heading[2].replace(/\s+#+\s*$/, "")) });
      i++;
      continue;
    }

    if (isRule(lines[i])) {
      blocks.push({ kind: "rule", quote });
      i++;
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = tableCells(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|?.+\|.+\|?\s*$/.test(lines[i])) rows.push({ cells: tableCells(lines[i++]) });
      blocks.push({ kind: "table", quote, head, rows });
      continue;
    }

    if (/^\s{0,3}>\s?/.test(lines[i])) {
      const quoted = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) quoted.push(lines[i++].replace(/^\s{0,3}>\s?/, ""));
      blocks.push(...readBlocks(quoted, quote + 1));
      continue;
    }

    const ordered = listKind(lines[i]);
    if (ordered) {
      const items = [];
      while (i < lines.length && listKind(lines[i]) === ordered) {
        items.push(listItem(lines[i++].replace(/^\s*(?:[-*+]|(?:\d+)[.)])\s+/, "")));
      }
      blocks.push({ kind: "list", quote, ordered: ordered === "ordered", items });
      continue;
    }

    // Always takes at least this line: one that only looks like a fence, such as
    // ```npm test```, must not stop the reader.
    const paragraph = [lines[i++]];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```+|~~~+)/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s{0,3}>/.test(lines[i]) &&
      !listKind(lines[i]) &&
      !isTableStart(lines, i) &&
      !isRule(lines[i])
    ) {
      paragraph.push(lines[i++]);
    }
    blocks.push({ kind: "paragraph", quote, spans: inlineSpans(paragraph.join(" ")) });
  }
  return blocks;
}

function listItem(text) {
  const task = text.match(/^\[([ xX])]\s+(.*)$/);
  return {
    task: task !== null,
    checked: task?.[1].toLowerCase() === "x",
    spans: inlineSpans(task ? task[2] : text),
  };
}

function inlineSpans(text) {
  const spans = [];
  const add = (run, href) => {
    if (run.text === "") return;
    const last = spans.at(-1);
    if (!last || last.href !== href) {
      spans.push({ href, runs: [run] });
      return;
    }
    const previous = last.runs.at(-1);
    if (previous.strong === run.strong && previous.em === run.em && previous.code === run.code) previous.text += run.text;
    else last.runs.push(run);
  };
  readInline(String(text ?? ""), { strong: false, em: false, code: false }, "", add);
  return spans;
}

function readInline(value, style, href, add) {
  const plain = (text) => add({ text, ...style }, href);
  let i = 0;
  while (i < value.length) {
    const next = firstIndex(value, ["`", "[", "*", "_"], i);
    if (next < 0) {
      plain(value.slice(i));
      return;
    }
    plain(value.slice(i, next));

    if (value[next] === "`") {
      const end = value.indexOf("`", next + 1);
      if (end < 0) {
        plain(value.slice(next));
        return;
      }
      add({ text: value.slice(next + 1, end), ...style, code: true }, href);
      i = end + 1;
      continue;
    }

    if (value[next] === "[") {
      const close = value.indexOf("](", next);
      const end = close >= 0 ? value.indexOf(")", close + 2) : -1;
      if (close < 0 || end < 0) {
        plain(value[next]);
        i = next + 1;
        continue;
      }
      const target = safeHref(value.slice(close + 2, end).trim());
      if (target) readInline(value.slice(next + 1, close), style, target, add);
      else plain(value.slice(next, end + 1));
      i = end + 1;
      continue;
    }

    const marker = value[next + 1] === value[next] ? value.slice(next, next + 2) : value[next];
    // An underscore inside a word belongs to the word: my_file_name.
    const insideWord = marker[0] === "_" && /\w/.test(value[next - 1] ?? "");
    const end = insideWord ? -1 : value.indexOf(marker, next + marker.length);
    if (end < 0) {
      plain(marker);
      i = next + marker.length;
      continue;
    }
    const inner = value.slice(next + marker.length, end);
    readInline(inner, { ...style, [marker.length === 2 ? "strong" : "em"]: true }, href, add);
    i = end + marker.length;
  }
}

function firstIndex(value, markers, from) {
  const found = markers.map((marker) => value.indexOf(marker, from)).filter((index) => index >= 0);
  return found.length ? Math.min(...found) : -1;
}

function listKind(line) {
  if (/^\s*(?:\d+)[.)]\s+/.test(line)) return "ordered";
  if (/^\s*[-*+]\s+/.test(line)) return "unordered";
  return "";
}

function isRule(line) {
  return /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

function isTableStart(lines, index) {
  if (index + 1 >= lines.length) return false;
  return /^\s*\|?.+\|.+\|?\s*$/.test(lines[index]) &&
    /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1]);
}

function tableCells(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => ({ spans: inlineSpans(cell.trim()) }));
}

function markdownLanguage(language) {
  const lang = String(language ?? "").trim().toLowerCase();
  if (["js", "javascript", "mjs", "cjs"].includes(lang)) return "javascript";
  if (["ts", "typescript", "tsx"].includes(lang)) return "typescript";
  if (["sh", "bash", "zsh", "shell"].includes(lang)) return "shell";
  if (["md", "markdown"].includes(lang)) return "markdown";
  if (["yml", "yaml"].includes(lang)) return "yaml";
  return ["json", "html", "css"].includes(lang) ? lang : "";
}

/** Web and mail links, and places in this site. Anything else, such as `javascript:`, is shown as text. */
function safeHref(href) {
  if (/^(https?:|mailto:)/i.test(href)) return href;
  if (/^(#|\/(?!\/)|\.\/|\.\.\/)/.test(href)) return href;
  return "";
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
