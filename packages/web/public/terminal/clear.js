// clear.all, clear.last, clear.first, and clear.range act on the scrollback only.

import { parseIdelLine, rowsToClear } from "../text/command-line.js";
import { line, terminalLines } from "./output.js";
import { activeOutput } from "./tabs.js";

export function clearTerminalLines(command) {
  const output = activeOutput();
  const lines = terminalLines(output);
  const { from, to, error } = rowsToClear(command, lines.length);
  if (error) {
    line("idel> " + command, "cmd");
    line(error, "err");
    return true;
  }
  // Clearing everything also takes the welcome card, which is not a row.
  if (["clear", "clear.all", "cleare.all"].includes(parseIdelLine(command).command)) output.replaceChildren();
  else for (const node of lines.slice(from, to)) node.remove();
  return true;
}
