// Hiding secrets in text that is about to leave the terminal. Nothing here touches the page.

import { escapeRegExp } from "./markdown.js";

const SECRET_NAME = "\\b([A-Z0-9_]*(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|PASS)[A-Z0-9_]*)\\s*=\\s*";

/** The text without keys, tokens and passwords, and without the words in `extra` (separated by commas or lines). */
export function redactSecrets(text, extra = "") {
  const words = extra.split(/[\n,]/).map((word) => word.trim()).filter(Boolean);
  const hidden = text
    .replace(/-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/g, "[hidden private key]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/g, "$1[hidden]")
    .replace(/\b(sk-[A-Za-z0-9_-]{16,})\b/g, "[hidden token]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{16,})\b/g, "[hidden token]")
    .replace(new RegExp(`${SECRET_NAME}([^\\s"'\`]+)`, "gi"), "$1=[hidden]")
    .replace(new RegExp(`${SECRET_NAME}["'\`]([^"'\`]+)["'\`]`, "gi"), '$1="[hidden]"');
  return words.reduce((result, word) => result.replace(new RegExp(escapeRegExp(word), "g"), "[hidden]"), hidden);
}
