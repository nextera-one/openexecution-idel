import type { Registry } from "@openexecution/registry";

import { currentBatchSegment, looseTokens } from "./complete.js";

/**
 * Typing less. Two shortcuts expand to a full command that the person sees
 * before it runs, so policy, audit, and history only ever hold real commands:
 *  - familiar shell names and initials: `touch`, `ls`, `cr.fi` → create.file
 *  - bare values fill required parameters: `touch a.txt` → create.file name=a.txt
 */

/** Commands people already know from a shell. */
const SHELL_NAMES: Record<string, string> = {
  cat: "read.file",
  cd: "change.path",
  chmod: "set.file.permission",
  cp: "copy.file",
  edit: "edit.file",
  find: "find.files",
  grep: "find.text",
  history: "list.history",
  ls: "list.folder",
  mkdir: "create.folder",
  mv: "move.file",
  pwd: "show.path",
  rm: "remove.file",
  rmdir: "remove.folder",
  tail: "tail.file",
  touch: "create.file",
};

/**
 * Command ids for a typed fragment, best first: an exact shell name, then ids
 * starting with the fragment, then ids it abbreviates.
 */
export function commandCandidates(fragment: string, registry: Registry): string[] {
  const ids = registry.list().map(({ id }) => id).sort();
  const known = SHELL_NAMES[fragment];
  const matches = ids.filter((id) => id.startsWith(fragment) && id !== known);
  const named = known !== undefined && ids.includes(known) ? [known] : [];
  if (named.length + matches.length > 0) return [...named, ...matches];
  return ids
    .filter((id) => abbreviates(fragment.replaceAll(".", ""), id.split(".")))
    .sort((left, right) => left.split(".").length - right.split(".").length);
}

/** `crfi` and `cf` both abbreviate create.file: leading letters of each word, in order. */
function abbreviates(letters: string, words: readonly string[]): boolean {
  if (words.length === 0) return letters === "";
  const [word, ...rest] = words as [string, ...string[]];
  for (let length = 1; length <= letters.length && letters[length - 1] === word[length - 1]; length++) {
    if (abbreviates(letters.slice(length), rest)) return true;
  }
  return false;
}

/**
 * The full line for a shorthand one, or `undefined` when there is nothing to
 * expand or more than one meaning. `preferred` settles an ambiguous abbreviation,
 * most used command first.
 */
export function expandShorthand(
  line: string,
  registry: Registry,
  preferred: readonly string[] = [],
): string | undefined {
  const segment = currentBatchSegment(line);
  const [head, ...rest] = looseTokens(segment.trim());
  if (head === undefined || /^[!?]/u.test(head)) return undefined;

  const candidates = registry.resolve(head) ? [head] : commandCandidates(head, registry);
  const id = SHELL_NAMES[head] === candidates[0] || candidates.length === 1
    ? candidates[0]
    : preferred.find((command) => candidates.includes(command));
  const params = id === undefined ? undefined : registry.resolve(id)?.def.params;
  if (id === undefined || params === undefined) return undefined;

  const named = new Set(rest.filter(isNamed).map((token) => token.slice(0, token.indexOf("="))));
  const required = Object.keys(params).filter((name) => params[name]!.required && !named.has(name));
  const optionalPath = Object.keys(params).filter((name) => !params[name]!.required && params[name]!.type === "path" && !named.has(name));
  const open = required.length > 0 ? required : optionalPath.slice(0, 1);
  const tokens: string[] = [];
  // `create.file na` is on its way to `name=`, not a file called "na".
  const unfinished = /\s$/u.test(segment) ? undefined : rest.at(-1);
  if (unfinished !== undefined && Object.keys(params).some((name) => name.startsWith(unfinished) && params[name]!.type !== "boolean")) {
    return undefined;
  }
  for (const token of rest) {
    if (isNamed(token)) {
      tokens.push(token);
    } else if (params[token]?.type === "boolean" && !named.has(token)) {
      tokens.push(`${token}=true`);
    } else {
      const name = open.shift();
      // A leftover value or a `-flag` means this is not a shorthand we understand.
      if (name === undefined || token.startsWith("-")) return undefined;
      tokens.push(`${name}=${token}`);
    }
  }

  const start = line.length - segment.length + (segment.length - segment.trimStart().length);
  const expanded = `${line.slice(0, start)}${[id, ...tokens].join(" ")}`;
  return expanded === line.trimEnd() ? undefined : expanded;
}

function isNamed(token: string): boolean {
  return /^[A-Za-z][A-Za-z0-9]*=/u.test(token);
}
