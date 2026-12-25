// Searching past output. Nothing here touches the page.

import { turnTime } from "./ask-context.js";
import { isAskAiCommand } from "./command-line.js";

/**
 * The commands and replies among the rows { text, kind } of a terminal, as
 * records { source, title, detail, text, row }. The kind is cmd for an echoed
 * line, ask for a question, skip for a row that is no output, or anything else.
 */
export function terminalRecords(rows, tabTitle) {
  const records = [];
  let replies = false;
  const add = (source, title, text, row) => records.push({ source, title, detail: `${tabTitle} · line ${row + 1}`, text, row });
  rows.forEach(({ text: raw, kind }, row) => {
    const text = raw.trim();
    if (text === "" || kind === "skip") return;
    if (kind === "ask") replies = false;
    else if (kind === "cmd" && text.startsWith("?")) replies = false;
    else if (kind === "cmd" || /^(?:nested\s+)?batch\s+\d+\/\d+>\s+\S/i.test(text)) {
      add("idel-command", "IDEL command", text, row);
      replies = !isAskAiCommand(text.slice(text.indexOf(">") + 1).trim());
    } else if (replies) add("idel-reply", "IDEL reply", text, row);
  });
  return records;
}

/** Saved questions and answers as records, newest first. */
export function turnRecords(turns) {
  return turns.toReversed().flatMap((turn) => {
    const detail = turnTime(turn) || "saved AI memory";
    return [
      { source: "ai-prompt", title: "AI prompt", detail, text: turn.question },
      { source: "ai-answer", title: "AI answer", detail, text: turn.answer },
    ].filter(({ text }) => text);
  });
}

/**
 * Finds a text in records { text, … }. Answers { error, total, results }, where
 * each result is its record plus `pieces`: a shortened text, cut into
 * { text, hit } so that the matches can be marked.
 */
export function searchRecords(records, query, { matchCase = false, regex = false } = {}, limit = 200) {
  if (!query.trim()) return { error: "Type to search.", total: 0, results: [] };
  let pattern;
  try {
    pattern = new RegExp(regex ? query : query.replace(/[\\^$*+?.()|{}[\]]/g, "\\$&"), matchCase ? "gm" : "gim");
  } catch (error) {
    return { error: `Invalid regex: ${error.message}`, total: 0, results: [] };
  }
  const results = [];
  let total = 0;
  for (const record of records) {
    pattern.lastIndex = 0;
    const match = pattern.exec(record.text);
    if (!match) continue;
    total += 1;
    if (results.length < limit) results.push({ ...record, pieces: cut(around(record.text, match), pattern) });
  }
  return { error: total ? "" : "No matches.", total, results };
}

function around(text, match) {
  const start = Math.max(0, match.index - 90);
  const end = Math.min(text.length, match.index + match[0].length + 140);
  return `${start > 0 ? "... " : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? " ..." : ""}`;
}

function cut(text, pattern) {
  const pieces = [];
  let last = 0;
  pattern.lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    if (match[0] === "") continue;
    if (match.index > last) pieces.push({ text: text.slice(last, match.index), hit: false });
    pieces.push({ text: match[0], hit: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) pieces.push({ text: text.slice(last), hit: false });
  return pieces;
}
