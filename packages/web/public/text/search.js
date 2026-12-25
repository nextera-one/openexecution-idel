// Searching past output. Nothing here touches the page.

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
