import { stat } from "node:fs/promises";

import { parse } from "@openexecution/parser";
import type { OpenLogWriter } from "@openexecution/openlogs";
import type { Registry } from "@openexecution/registry";
import type { OpenLogRecord, ParamValue } from "@openexecution/types";

import { currentBatchSegment } from "./complete.js";
import { formatHistoryCommand } from "./meta.js";
import { expandShorthand } from "./shorthand.js";

/**
 * Suggests the next command from what the person ran before. It is local
 * arithmetic over the audit log, which is already secret-redacted: no model, no
 * network, no second history file.
 *
 * Suggestions are text to accept or ignore. Nothing here runs a command, and an
 * accepted one goes through the same policy as a typed one. A destructive
 * command is never predicted: it is only completed once its name is typed.
 */

export interface PastCommand {
  /** The command line, as it could be typed again. */
  command: string;
  /** Registry id, or `!` for native passthrough. */
  id: string;
  params: Readonly<Record<string, ParamValue>>;
  cwd: string;
  at: number;
  succeeded: boolean;
  /** Harmless enough to be offered before the person starts typing it. */
  predictable: boolean;
}

export interface Suggestion {
  /** The whole line, ready to replace what is typed. */
  command: string;
  /** `next`: usually follows the last command. `history`: used before. `shorthand`: expands what is typed. */
  reason: "next" | "history" | "shorthand";
  /** How often this was seen, as evidence for the suggestion. */
  times: number;
  /** Good enough to show unasked. On an empty line that takes a habit, not one occurrence. */
  confident: boolean;
}

export interface SuggestOptions {
  /** What is typed so far. Empty asks for the next command. */
  line?: string;
  cwd?: string;
  limit?: number;
  now?: number;
}

const HISTORY_RECORDS = 5_000;
/** Longer lines are file contents or scripts, not something to repeat. */
const MAX_COMMAND_LENGTH = 300;
/** Commands further apart than this belong to different pieces of work. */
const SESSION_GAP_MS = 30 * 60_000;
const HALF_LIFE_MS = 14 * 24 * 60 * 60_000;
const NATIVE_DESTRUCTIVE =
  /(?:^|[\s;&|(])(?:sudo|rm|rmdir|del|erase|rd|remove-item|dd|mkfs\S*|shred|kill|killall|pkill|shutdown|reboot|format)(?:\s|$)|\s--(?:force|hard|delete)\b|\s-delete\b|\bpush\b[^;&|]*\s-f\b/iu;

/** Past commands from audit records, oldest first. AI and CI activity is not the person's habit. */
export function pastCommands(records: readonly OpenLogRecord[], registry: Registry): PastCommand[] {
  const past: PastCommand[] = [];
  for (const record of records) {
    if (record.source === "agent" || record.source === "ci" || record.result === "started") continue;
    const native = record.source === "native";
    const def = native ? undefined : registry.resolve(record.ast.command)?.def;
    if (!native && def === undefined) continue;
    // The log also holds defaults the person never typed.
    const params = Object.fromEntries(
      Object.entries(native ? {} : record.ast.params).filter(([name, value]) => value !== def?.params[name]?.default),
    );
    const command = native
      ? `! ${record.command.replace(/^!\s*/u, "")}`
      : commandLine(record.ast.command, params);
    if (command.length > MAX_COMMAND_LENGTH || command.includes("REDACTED") || /[\r\n]/u.test(command)) continue;

    const entry: PastCommand = {
      command,
      id: native ? "!" : record.ast.command,
      params,
      cwd: record.cwd,
      at: Date.parse(record.timestamp),
      succeeded: record.result === "success" || record.result === "dry_run",
      predictable: def === undefined
        ? !NATIVE_DESTRUCTIVE.test(command)
        : isLowImpact(record.risk) && isLowImpact(def.riskDefault) && def.safety?.destructive !== true,
    };
    // A preview followed by the real run is one command, and so is a retry.
    const last = past.at(-1);
    if (last?.command === entry.command && last.cwd === entry.cwd) {
      past[past.length - 1] = { ...entry, succeeded: entry.succeeded || last.succeeded };
    } else {
      past.push(entry);
    }
  }
  return past;
}

export function suggest(
  past: readonly PastCommand[],
  registry: Registry,
  { line = "", cwd, limit = 5, now = Date.now() }: SuggestOptions = {},
): Suggestion[] {
  const segment = currentBatchSegment(line);
  const typed = segment.trimStart();
  const before = line.slice(0, line.length - typed.length);
  // In `a && b` the step before the one being typed is what came last.
  const context = precedingSteps(before, cwd, registry) ?? past;

  const found = new Map<string, Omit<Suggestion, "confident"> & { score: number }>();
  const add = (command: string, reason: Suggestion["reason"], score: number): void => {
    const known = found.get(command);
    if (known === undefined) found.set(command, { command, reason, score, times: 1 });
    else {
      known.score += score;
      known.times++;
      if (reason === "next") known.reason = "next";
    }
  };
  const weight = (entry: PastCommand): number =>
    0.5 ** (Math.max(0, now - entry.at) / HALF_LIFE_MS) * (entry.cwd === cwd ? 1.5 : 1);

  const last = context.at(-1);
  const beforeLast = context.at(-2);
  if (last !== undefined) {
    const varied = new Map<string, PastCommand[]>();
    for (let index = 0; index + 1 < past.length; index++) {
      const from = past[index]!;
      const next = past[index + 1]!;
      if (from.id !== last.id || !next.succeeded || next.at - from.at > SESSION_GAP_MS) continue;
      if (from.command === last.command) {
        const sameLeadUp = index > 0 && past[index - 1]!.command === beforeLast?.command;
        add(next.command, "next", weight(next) * (sameLeadUp ? 7 : 4));
      } else if (last.id !== "!") {
        const carried = carryOver(next, from, last);
        if (carried !== undefined) add(carried, "next", weight(next) * 3);
        else varied.set(next.id, [...(varied.get(next.id) ?? []), next]);
      }
    }
    for (const steps of varied.values()) {
      const command = commonStart(steps);
      if (command !== undefined) for (const step of steps) add(command, "next", weight(step));
    }
  }
  const usable = past.filter((entry) => entry.succeeded);
  for (const entry of usable) add(entry.command, "history", weight(entry) * 0.2);

  const facts = new Map(usable.map((entry) => [entry.command, entry]));
  const offered = [...found.values()]
    .filter(({ command, reason, times }) => {
      if (command === last?.command && typed === "") return false;
      if (typed !== "") {
        if (!command.startsWith(typed) || command === typed.trimEnd()) return false;
        if (facts.get(command)?.predictable === false) return /^(?:!\s*)?\S+\s/u.test(typed);
        return true;
      }
      // Carried-over commands are new, and only ever built from harmless ones.
      return facts.get(command)?.predictable !== false && (reason === "next" || times > 1);
    })
    .sort((left, right) => right.score - left.score || (left.command < right.command ? -1 : 1))
    .map(({ command, reason, times }): Suggestion => ({
      command: before + command,
      reason,
      times,
      confident: typed !== "" || (reason === "next" && times > 1),
    }));

  const expanded = typed === "" ? undefined : expandShorthand(line, registry, mostUsed(usable));
  return [
    ...(expanded === undefined ? [] : [{ command: expanded, reason: "shorthand" as const, times: 0, confident: true }]),
    ...offered.filter(({ command }) => command !== expanded),
  ].slice(0, limit);
}

/**
 * The same step for a new target. After `create.folder name=a` came
 * `create.file name=a/index.md`; after `create.folder name=b` this gives
 * `create.file name=b/index.md`. Never done for anything destructive.
 */
function carryOver(next: PastCommand, from: PastCommand, to: PastCommand): string | undefined {
  if (!next.predictable) return undefined;
  const params: Record<string, ParamValue> = { ...next.params };
  let changed = false;
  for (const [key, was] of Object.entries(from.params)) {
    const now = to.params[key];
    if (typeof was !== "string" || typeof now !== "string" || was === now || was === "." || was === "") continue;
    for (const [name, value] of Object.entries(params)) {
      if (typeof value !== "string") continue;
      if (value === was || value.startsWith(`${was}/`) || value.startsWith(`${was}\\`)) {
        params[name] = now + value.slice(was.length);
        changed = true;
      }
    }
  }
  if (!changed) return undefined;
  const command = commandLine(next.id, params);
  return command === to.command ? undefined : command;
}

/**
 * What the same kind of step has in common: the whole command if it never
 * changes, or `create.folder name=` when each time had a new name.
 */
function commonStart(steps: readonly PastCommand[]): string | undefined {
  const [first] = steps as [PastCommand, ...PastCommand[]];
  if (steps.every(({ command }) => command === first.command)) return first.command;
  if (!steps.every(({ predictable }) => predictable)) return undefined;
  const names = Object.keys(first.params);
  const changing = names.findIndex((name) => steps.some(({ params }) => params[name] !== first.params[name]));
  if (changing < 0) return undefined;
  const fixed = Object.fromEntries(names.slice(0, changing).map((name) => [name, first.params[name]!]));
  return `${commandLine(first.id, fixed)} ${names[changing]}=`;
}

function commandLine(command: string, params: Readonly<Record<string, ParamValue>>): string {
  return formatHistoryCommand({ command, source: "idel", ast: { command, params } });
}

function precedingSteps(before: string, cwd: string | undefined, registry: Registry): PastCommand[] | undefined {
  const step = currentBatchSegment(before.trimEnd().replace(/&&$/u, "")).trim();
  if (step === "") return undefined;
  try {
    const ast = parse(step, { cwd: cwd ?? ".", source: "idel" });
    if (!("params" in ast) || registry.resolve(ast.command) === undefined) return [];
    const command = commandLine(ast.command, ast.params);
    return [{ command, id: ast.command, params: ast.params, cwd: cwd ?? ".", at: Date.now(), succeeded: true, predictable: true }];
  } catch {
    return [];
  }
}

function mostUsed(past: readonly PastCommand[]): string[] {
  const uses = new Map<string, number>();
  for (const { id } of past) uses.set(id, (uses.get(id) ?? 0) + 1);
  return [...uses].sort(([, left], [, right]) => right - left).map(([id]) => id);
}

function isLowImpact(risk: string): boolean {
  return risk === "LOW" || risk === "MEDIUM";
}

/** Past commands, re-read only when the audit log has changed. */
export class CommandHistory {
  private cached: { version: string; past: PastCommand[] } | undefined;

  constructor(
    private readonly writer: OpenLogWriter | undefined,
    private readonly registry: Registry,
  ) {}

  /** Never throws: an unreadable log means no suggestions, not a broken prompt. */
  async load(): Promise<readonly PastCommand[]> {
    if (this.writer === undefined) return [];
    try {
      const { mtimeMs, size } = await stat(this.writer.path);
      const version = `${mtimeMs}:${size}`;
      if (this.cached?.version !== version) {
        this.cached = { version, past: pastCommands(await this.writer.read(HISTORY_RECORDS), this.registry) };
      }
      return this.cached.past;
    } catch {
      return [];
    }
  }
}
