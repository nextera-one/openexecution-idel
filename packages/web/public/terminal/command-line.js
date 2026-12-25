// Reading a typed command line. The server's parser stays the authority.

export function quoteDictionaryValue(value) {
  const text = String(value);
  if (!/[\s"'\\]/.test(text)) return text;
  return `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

export function parseIdelLine(value) {
  const tokens = tokenizeIdel(value.trim());
  const [command = "", ...rest] = tokens;
  const params = {};
  const args = [];
  for (const token of rest) {
    const eq = token.indexOf("=");
    if (eq <= 0) {
      args.push(token);
      continue;
    }
    params[token.slice(0, eq)] = token.slice(eq + 1);
  }
  return { command, params, args };
}

export function tokenizeIdel(value) {
  const tokens = [];
  let i = 0;
  while (i < value.length) {
    while (i < value.length && /\s/.test(value[i])) i++;
    if (i >= value.length) break;
    let token = "";
    while (i < value.length && !/\s/.test(value[i])) {
      const ch = value[i];
      if (ch === "'" || ch === '"') {
        const quote = ch;
        i++;
        while (i < value.length) {
          const q = value[i];
          if (q === "\\") {
            if (i + 1 < value.length) token += value[i + 1];
            i += 2;
            continue;
          }
          if (q === quote) {
            i++;
            break;
          }
          token += q;
          i++;
        }
        continue;
      }
      if (ch === "\\") {
        if (i + 1 < value.length) token += value[i + 1];
        i += 2;
        continue;
      }
      token += ch;
      i++;
    }
    tokens.push(token);
  }
  return tokens;
}

export function isEditorCommand(value) {
  const parsed = parseIdelLine(value);
  return parsed.command === "open.editor" || parsed.command === "edit.file";
}

export function isAskAiCommand(value) {
  return parseIdelLine(value).command === "ask.ai";
}

export function parseLearnCommand(value) {
  let tokens = tokenizeIdel(value.trim());
  if (tokens[0] === "idel") tokens = tokens.slice(1);
  const head = tokens[0];
  if (head !== "learn" && head !== "learn.cli") return null;
  let cli = "";
  let write = false;
  for (const token of tokens.slice(1)) {
    if (token === "--write" || token === "write=true") {
      write = true;
      continue;
    }
    if (token === "write=false") {
      write = false;
      continue;
    }
    const eq = token.indexOf("=");
    if (eq > 0) {
      const key = token.slice(0, eq);
      if (key === "cli" || key === "name" || key === "tool") cli = token.slice(eq + 1);
      continue;
    }
    if (!cli && !token.startsWith("-")) cli = token;
  }
  return { cli, write };
}

export function splitBatchLine(value) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("!")) return [trimmed];
  const parts = [];
  let start = 0;
  let quote;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "&" && value[i + 1] === "&") {
      const part = value.slice(start, i).trim();
      if (!part) throw new Error("Empty command in batch near `&&`");
      parts.push(part);
      i += 1;
      start = i + 1;
    }
  }
  const tail = value.slice(start).trim();
  if (!tail) throw new Error("Empty command in batch near `&&`");
  parts.push(tail);
  return parts;
}

export function isBatchLine(value) {
  try {
    return splitBatchLine(value).length > 1;
  } catch {
    return true;
  }
}

export function askAiIntent(value) {
  const tokens = tokenizeIdel(value.trim());
  if (tokens[0] !== "ask.ai") return "";
  const rest = tokens.slice(1);
  const promptKeys = new Set(["prompt", "question", "intent", "message", "text"]);
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    const eq = token.indexOf("=");
    if (eq <= 0) continue;
    const key = token.slice(0, eq);
    if (!promptKeys.has(key)) continue;
    const words = [token.slice(eq + 1)];
    for (let j = i + 1; j < rest.length; j++) {
      if (/^[a-z][a-zA-Z0-9]*=/.test(rest[j])) break;
      words.push(rest[j]);
    }
    return words.join(" ").trim();
  }
  return rest.filter((token) => !/^[a-z][a-zA-Z0-9]*=/.test(token)).join(" ").trim();
}

export function currentBatchSegmentStart(value) {
  const trimmed = value.trimStart();
  if (trimmed.startsWith("!")) return 0;
  let start = 0;
  let quote;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "&" && value[i + 1] === "&") {
      start = i + 2;
      i += 1;
    }
  }
  return start;
}

export function lastTokenBounds(value) {
  if (endsWithTokenSeparator(value)) return { start: value.length, end: value.length };
  let start = 0;
  let quote;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) start = i + 1;
  }
  return { start, end: value.length };
}

function endsWithTokenSeparator(value) {
  if (!/\s$/.test(value)) return false;
  let quote;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
  }
  return quote === undefined && !escaped;
}

export function multilineCommands(value) {
  return String(value)
    .split(/\r?\n/)
    .map((lineText) => lineText.trim())
    .filter(Boolean);
}
