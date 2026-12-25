import { readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

import type { Registry } from "@openexecution/registry";

import { commandCandidates } from "./shorthand.js";

/**
 * Registry-driven autocomplete (spec §24, Module 3), shared by the CLI, the web
 * terminal, and the AI console:
 *  - command completion:   `create.` → create.file, create.folder
 *  - shorthand completion: `ls` or `lf` → list.folder
 *  - parameter completion: `remove.folder ` → name=, recursive=, force=, dryRun=
 *  - value completion:     `remove.folder name=` → local paths (dist, build, …)
 *
 * Everything comes from the registry, so the command set drives completion.
 * With `workspaceRoot`, path completion never lists anything outside it.
 */
export function complete(input: string, registry: Registry, cwd: string, workspaceRoot?: string): string[] {
  const segment = currentBatchSegment(input);
  const trimmed = segment.replace(/^\s+/, "");
  if (trimmed.startsWith("!")) return completeNative(segment, cwd, workspaceRoot);
  if (!trimmed) return commandCandidates("", registry);

  const tokens = looseTokens(trimmed);
  const head = tokens[0] ?? "";
  const atTokenBoundary = endsWithTokenSeparator(segment);

  // Still typing the command name (no space yet).
  if (tokens.length <= 1 && !atTokenBoundary) {
    return commandCandidates(head, registry);
  }

  const resolved = registry.resolve(head);
  if (!resolved) {
    // Unknown command, nothing structured to offer.
    return [];
  }

  const last = atTokenBoundary ? "" : currentToken(segment);

  // Value completion: `key=<partial>`.
  const eq = last.indexOf("=");
  if (eq >= 0) {
    const key = last.slice(0, eq);
    const partial = last.slice(eq + 1);
    const schema = resolved.def.params[key];
    if (schema?.enum) {
      return schema.enum
        .map(String)
        .filter((v) => v.startsWith(partial))
        .map((v) => `${key}=${v}`);
    }
    if (schema?.type === "boolean") {
      return ["true", "false"]
        .filter((v) => v.startsWith(partial))
        .map((v) => `${key}=${v}`);
    }
    if (schema?.type === "path") {
      return completePath(partial, cwd, workspaceRoot).map((p) => `${key}=${p}`);
    }
    return [];
  }

  // Parameter-name completion: offer remaining `key=` for unset params.
  const used = new Set(
    tokens.slice(1).map((t) => {
      const i = t.indexOf("=");
      return i >= 0 ? t.slice(0, i) : t;
    }),
  );
  return Object.keys(resolved.def.params)
    .filter((p) => !used.has(p))
    .filter((p) => p.startsWith(last))
    .map((p) => `${p}=`);
}

/** The `&&` step being typed: the text after the last top-level separator. */
export function currentBatchSegment(input: string): string {
  const trimmed = input.trimStart();
  if (trimmed.startsWith("!")) return input;
  let start = 0;
  let quote: string | undefined;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (c === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (c === quote) quote = undefined;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === "&" && input[i + 1] === "&") {
      start = i + 2;
      i += 1;
    }
  }
  return input.slice(start);
}

/**
 * The readline completer expects the substring being completed, not the whole
 * line. `complete()` returns replacement tokens, so hosts can use this helper
 * to tell readline/web UIs which token those replacements apply to.
 */
export function completionFragment(input: string): string {
  const trimmed = input.replace(/^\s+/, "");
  if (!trimmed) return "";
  if (trimmed.startsWith("!") && /^!\s*$/.test(trimmed)) return "";
  if (!trimmed.includes(" ") && !endsWithTokenSeparator(input)) return trimmed;
  return endsWithTokenSeparator(input) ? "" : currentToken(input);
}

function outside(workspaceRoot: string | undefined, path: string): boolean {
  return workspaceRoot !== undefined && !isWithinWorkspace(workspaceRoot, path);
}

/** True only when candidate is the root itself or a descendant of it. */
export function isWithinWorkspace(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/** Local path suggestions for `path` params (spec §24 "local path suggestions"). */
function completePath(partial: string, cwd: string, workspaceRoot: string | undefined): string[] {
  try {
    const parsed = unwrapQuote(partial);
    const pathPartial = parsed.value;
    if (pathPartial.includes("\0")) return [];
    if (workspaceRoot !== undefined && isAbsolute(normalizeForPlatform(pathPartial))) return [];
    const trailingSep = endsWithPathSep(pathPartial);
    const dirText =
      pathPartial === ""
        ? "."
        : trailingSep
          ? pathPartial
          : parentPathText(pathPartial) || ".";
    const prefix = pathPartial === "" || trailingSep ? "" : lastPathSegment(pathPartial);
    const lexicalDir = resolve(cwd, normalizeForPlatform(dirText));
    if (outside(workspaceRoot, lexicalDir)) return [];
    const canonicalDir = realpathSync.native(lexicalDir);
    if (outside(workspaceRoot, canonicalDir)) return [];
    const entries = readdirSync(canonicalDir);
    const prefixCmp = process.platform === "win32" ? prefix.toLowerCase() : prefix;
    return entries
      .filter((e) => {
        const entryCmp = process.platform === "win32" ? e.toLowerCase() : e;
        return entryCmp.startsWith(prefixCmp);
      })
      .slice(0, 50)
      .map((e) => {
        const base = pathPartial === "" || trailingSep
          ? `${pathPartial}${e}`
          : `${parentPathText(pathPartial)}${e}`;
        const full = resolve(canonicalDir, e);
        let isDir = false;
        try {
          const canonical = realpathSync.native(full);
          if (outside(workspaceRoot, canonical)) return undefined;
          isDir = statSync(canonical).isDirectory();
        } catch {
          return undefined;
        }
        const candidate = isDir ? `${base}${preferredSep(pathPartial)}` : base;
        return rewrapPath(candidate, parsed.quote, isDir);
      })
      .filter((candidate): candidate is string => candidate !== undefined);
  } catch {
    return [];
  }
}

function completeNative(input: string, cwd: string, workspaceRoot: string | undefined): string[] {
  const body = input.replace(/^\s*!\s?/, "");
  const token = endsWithTokenSeparator(body) ? "" : currentToken(body);
  const value = unwrapQuote(token).value;
  const pathish =
    value === "" ||
    value.startsWith(".") ||
    value.startsWith("/") ||
    value.startsWith("~") ||
    /^[A-Za-z]:/.test(value) ||
    value.includes("/") ||
    value.includes("\\");
  return pathish ? completePath(token, cwd, workspaceRoot) : [];
}

/** Whitespace-separated tokens with quotes left in place; tolerates unfinished input. */
export function looseTokens(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i]!)) i++;
    if (i >= input.length) break;
    const start = i;
    let quote: string | undefined;
    let escaped = false;
    while (i < input.length) {
      const c = input[i]!;
      if (escaped) {
        escaped = false;
        i++;
        continue;
      }
      if (c === "\\") {
        escaped = true;
        i++;
        continue;
      }
      if (quote) {
        if (c === quote) quote = undefined;
        i++;
        continue;
      }
      if (c === "'" || c === '"') {
        quote = c;
        i++;
        continue;
      }
      if (/\s/.test(c)) break;
      i++;
    }
    tokens.push(input.slice(start, i));
  }
  return tokens;
}

function currentToken(input: string): string {
  let start = 0;
  let quote: string | undefined;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (c === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (c === quote) quote = undefined;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (/\s/.test(c)) start = i + 1;
  }
  return input.slice(start);
}

export function endsWithTokenSeparator(input: string): boolean {
  if (!/\s$/.test(input)) return false;
  let quote: string | undefined;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (c === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (c === quote) quote = undefined;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
  }
  return quote === undefined && !escaped;
}

function unwrapQuote(value: string): { quote?: string; value: string } {
  const first = value[0];
  if (first === "'" || first === '"') return { quote: first, value: value.slice(1) };
  return { value };
}

function rewrapPath(value: string, quote: string | undefined, isDir: boolean): string {
  const needsQuote = quote !== undefined || /\s/.test(value);
  if (!needsQuote) return value;
  const q = quote ?? '"';
  const escaped = value.replaceAll("\\", "\\\\").replaceAll(q, `\\${q}`);
  return `${q}${escaped}${isDir ? "" : q}`;
}

function endsWithPathSep(value: string): boolean {
  return value.endsWith("/") || value.endsWith("\\");
}

function parentPathText(value: string): string {
  const idx = Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\"));
  return idx >= 0 ? value.slice(0, idx + 1) : "";
}

function lastPathSegment(value: string): string {
  const idx = Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\"));
  return idx >= 0 ? value.slice(idx + 1) : value;
}

function preferredSep(value: string): string {
  if (value.includes("\\") && !value.includes("/")) return "\\";
  return "/";
}

function normalizeForPlatform(value: string): string {
  return sep === "\\" ? value.replaceAll("/", "\\") : value.replaceAll("\\", "/");
}
