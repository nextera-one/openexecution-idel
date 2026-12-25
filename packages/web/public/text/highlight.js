// Syntax colors for the file editor and code blocks, as pieces of text to show.

const htmlRules = [
  { className: "tok-comment", re: /<!--[\s\S]*?-->/y },
  { className: "tok-tag", re: /<\/?[A-Za-z][^>]*>/y },
  { className: "tok-entity", re: /&[A-Za-z0-9#]+;/y },
];
const cssRules = [
  { className: "tok-comment", re: /\/\*[\s\S]*?\*\//y },
  { className: "tok-string", re: /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/y },
  { className: "tok-keyword", re: /@[A-Za-z-]+/y },
  { className: "tok-number", re: /-?\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|s|ms)?\b/y },
  { className: "tok-key", re: /--?[A-Za-z][A-Za-z0-9-]*(?=\s*:)/y },
  { className: "tok-punct", re: /[{}:;,()]/y },
];
const jsRules = [
  { className: "tok-comment", re: /\/\/[^\n]*|\/\*[\s\S]*?\*\//y },
  { className: "tok-string", re: /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/y },
  {
    className: "tok-keyword",
    re: /\b(?:async|await|break|case|catch|class|const|continue|default|else|export|extends|false|finally|for|from|function|if|import|in|interface|let|new|null|return|switch|true|try|type|undefined|var|while|yield)\b/y,
  },
  { className: "tok-number", re: /\b\d+(?:\.\d+)?\b/y },
  { className: "tok-key", re: /\b[A-Za-z_$][\w$]*(?=\s*:)/y },
  { className: "tok-punct", re: /[{}[\]().,;:?]/y },
];
const markdownRules = [
  { className: "tok-keyword", re: /^#{1,6}[^\n]*/my },
  { className: "tok-string", re: /`[^`\n]+`/y },
  { className: "tok-key", re: /\[[^\]]+\]\([^)]+\)/y },
  { className: "tok-comment", re: /^>\s.*$/my },
];
const shellRules = [
  { className: "tok-comment", re: /#[^\n]*/y },
  { className: "tok-string", re: /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/y },
  { className: "tok-keyword", re: /\b(?:case|do|done|elif|else|esac|fi|for|function|if|in|then|while)\b/y },
  { className: "tok-key", re: /\$[A-Za-z_][A-Za-z0-9_]*|\$\{[^}]+\}/y },
];
const yamlRules = [
  { className: "tok-comment", re: /#[^\n]*/y },
  { className: "tok-string", re: /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/y },
  { className: "tok-key", re: /^[ \t-]*[A-Za-z0-9_.-]+(?=\s*:)/my },
  { className: "tok-keyword", re: /\b(?:true|false|null)\b/y },
  { className: "tok-number", re: /-?\b\d+(?:\.\d+)?\b/y },
];

export function languageForPath(file) {
  const lower = String(file).toLowerCase();
  if (lower.endsWith(".json") || lower.endsWith(".jsonl")) return "json";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "javascript";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh")) return "shell";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
  return "text";
}

/** The code as pieces in order. `cls` is a `tok-…` class, or empty for plain text. */
export function highlightPieces(code, language) {
  if (language === "json") return highlightJson(code);
  if (language === "html") return highlightByRules(code, htmlRules);
  if (language === "css") return highlightByRules(code, cssRules);
  if (language === "javascript" || language === "typescript") return highlightByRules(code, jsRules);
  if (language === "markdown") return highlightByRules(code, markdownRules);
  if (language === "shell") return highlightByRules(code, shellRules);
  if (language === "yaml") return highlightByRules(code, yamlRules);
  return code ? [{ text: code, cls: "" }] : [];
}

/** The pieces of every line, without the line breaks. */
export function highlightLines(code, language) {
  const lines = [[]];
  for (const { text, cls } of highlightPieces(code, language)) {
    for (const [index, part] of text.split("\n").entries()) {
      if (index > 0) lines.push([]);
      if (part) lines.at(-1).push({ text: part, cls });
    }
  }
  return lines;
}

function highlightJson(code) {
  const rules = [
    {
      className: "tok-string",
      re: /"(?:\\[\s\S]|[^"\\])*"/y,
      classify: (value, input, end) => {
        let i = end;
        while (/\s/.test(input[i] ?? "")) i++;
        return input[i] === ":" ? "tok-key" : "tok-string";
      },
    },
    { className: "tok-number", re: /-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/iy },
    { className: "tok-keyword", re: /\b(?:true|false|null)\b/y },
    { className: "tok-punct", re: /[{}[\],:]/y },
  ];
  return highlightByRules(code, rules);
}

function highlightByRules(code, rules) {
  const pieces = [];
  let plainFrom = 0;
  let i = 0;
  while (i < code.length) {
    let matched = false;
    for (const rule of rules) {
      rule.re.lastIndex = i;
      const m = rule.re.exec(code);
      if (!m || m.index !== i || m[0] === "") continue;
      const text = m[0];
      if (plainFrom < i) pieces.push({ text: code.slice(plainFrom, i), cls: "" });
      pieces.push({ text, cls: rule.classify ? rule.classify(text, code, i + text.length) : rule.className });
      i += text.length;
      plainFrom = i;
      matched = true;
      break;
    }
    if (!matched) i++;
  }
  if (plainFrom < code.length) pieces.push({ text: code.slice(plainFrom), cls: "" });
  return pieces;
}
