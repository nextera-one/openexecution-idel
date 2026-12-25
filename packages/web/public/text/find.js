// Find and replace in a text. A match is { start, end }.

export function findMatches(text, query, caseSensitive) {
  if (!query) return [];
  const flags = caseSensitive ? "g" : "gi";
  return [...text.matchAll(new RegExp(RegExp.escape?.(query) ?? query.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&"), flags))]
    .map(({ 0: found, index }) => ({ start: index, end: index + found.length }));
}

/** Which match is exactly the selection, or -1. */
export function selectedMatch(matches, start, end) {
  return matches.findIndex((match) => match.start === start && match.end === end);
}

/** The match after the selection, or before it, going round at the ends; -1 if there is none. */
export function nextMatch(matches, start, end, backwards) {
  const count = matches.length;
  if (!count) return -1;
  const selected = selectedMatch(matches, start, end);
  if (selected >= 0) return (selected + (backwards ? count - 1 : 1)) % count;
  const found = backwards ? matches.findLastIndex((match) => match.start < start) : matches.findIndex((match) => match.start >= end);
  return found >= 0 ? found : backwards ? count - 1 : 0;
}

export function replaceMatches(text, matches, replacement) {
  let result = "";
  let from = 0;
  for (const { start, end } of matches) {
    result += text.slice(from, start) + replacement;
    from = end;
  }
  return result + text.slice(from);
}
