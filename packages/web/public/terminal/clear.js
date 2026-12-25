// clear.all, clear.last, clear.first, and clear.range act on the scrollback only.

import { parseIdelLine, splitBatchLine } from "./command-line.js";
import { line, terminalLines } from "./output.js";
import { activeOutput } from "./tabs.js";

export function clearTerminalLines(command) {
  const parsed = parseIdelLine(command);
  const name = parsed.command === "clear" || parsed.command === "cleare.all" ? "clear.all" : parsed.command;
  const output = activeOutput();
  const lines = terminalLines(output);
  const positional = parsed.args[0];

  if (name === "clear.all") {
    output.replaceChildren();
    return true;
  }

  if (name === "clear.last" || name === "clear.first") {
    const limit = positiveInteger(parsed.params.limit ?? positional ?? 1);
    if (!limit) return clearUsage(command, "limit must be a positive number.");
    const selected = name === "clear.last" ? lines.slice(-limit) : lines.slice(0, limit);
    for (const node of selected) node.remove();
    output.scrollTop = output.scrollHeight;
    return true;
  }

  if (name === "clear.range") {
    const from = positiveInteger(parsed.params.from);
    const to = positiveInteger(parsed.params.to);
    if (!from || !to) return clearUsage(command, "from and to must be positive row numbers.");
    if (from > to) return clearUsage(command, "from must be less than or equal to to.");
    const selected = lines.slice(from - 1, to);
    for (const node of selected) node.remove();
    output.scrollTop = Math.min(output.scrollTop, output.scrollHeight);
    return true;
  }

  return false;
}

export function isLocalClearCommand(command) {
  const parsed = parseIdelLine(command);
  return new Set(["clear", "clear.all", "clear.last", "clear.first", "clear.range", "cleare.all"]).has(parsed.command);
}

export function isSingleLocalClearCommand(command) {
  if (!isLocalClearCommand(command)) return false;
  try {
    return splitBatchLine(command).length === 1;
  } catch {
    return false;
  }
}

function clearUsage(command, reason) {
  line("idel> " + command, "cmd");
  line(`${reason} Usage: clear.all | clear.last limit=10 | clear.first limit=10 | clear.range from=2 to=5`, "err");
  return true;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}
