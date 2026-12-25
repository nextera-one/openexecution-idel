// Running IDEL commands and batches.

import { postSse } from "./api.js";
import { refreshLogs } from "./audit-log.js";
import { clearTerminalLines } from "./clear.js";
import { isLocalClearCommand, isWorkflowCommand, multilineCommands } from "../text/command-line.js";
import { outcomeSucceeded, renderCommandApprovalPrompt, renderOutcome } from "./outcome.js";
import { line, markdownLine } from "./output.js";
import { handleWorkflowCommand } from "./workflows.js";

export async function runIdel(command) {
  line("idel> " + command, "cmd");
  await postSse("/api/run/stream", { command, dryRun: false }, (event, data) => {
    if (event === "text" && data.text?.trim()) markdownLine(data.text.replace(/\n+$/, ""), "text");
    else if (event === "outcome") {
      renderOutcome(data);
      renderCommandApprovalPrompt(command, data);
    }
    else if (event === "batch_start") line(`batch: ${data.commands?.length ?? 0} step(s)`, "muted");
    else if (event === "batch_step") line(`batch ${data.index}/${data.total}> ${data.command}`, "muted");
    else if (event === "batch_stop") {
      const skipped = Math.max(0, Number(data.total ?? 0) - Number(data.index ?? 0));
      line(`batch stopped at step ${data.index}; ${skipped} step(s) skipped`, "err");
    }
    else if (event === "error") line("Error: " + (data.error ?? "unknown"), "err");
  });
  void refreshLogs();
}

export async function runMultilineBatch(raw) {
  const commands = multilineCommands(raw);
  line("idel> " + raw, "cmd");
  line(`batch: ${commands.length} step(s)`, "muted");
  for (let i = 0; i < commands.length; i++) {
    const command = commands[i];
    line(`batch ${i + 1}/${commands.length}> ${command}`, "muted");
    const ok = await runBatchStep(command);
    if (!ok) {
      const skipped = Math.max(0, commands.length - i - 1);
      if (skipped) line(`batch stopped at step ${i + 1}; ${skipped} step(s) skipped`, "err");
      break;
    }
  }
  void refreshLogs();
}

async function runBatchStep(command) {
  if (isLocalClearCommand(command)) return clearTerminalLines(command);
  if (isWorkflowCommand(command)) return await handleWorkflowCommand(command);
  let lastOutcome;
  let stopped = false;
  let errored = false;
  await postSse("/api/run/stream", { command, dryRun: false }, (event, data) => {
    if (event === "outcome") {
      lastOutcome = data;
      renderOutcome(data);
      renderCommandApprovalPrompt(command, data);
    } else if (event === "batch_start") line(`nested batch: ${data.commands?.length ?? 0} step(s)`, "muted");
    else if (event === "batch_step") line(`nested batch ${data.index}/${data.total}> ${data.command}`, "muted");
    else if (event === "batch_stop") {
      stopped = true;
      line(`nested batch stopped at step ${data.index}`, "err");
    }
    else if (event === "error") {
      errored = true;
      line("Error: " + (data.error ?? "unknown"), "err");
    }
  });
  return !errored && !stopped && outcomeSucceeded(lastOutcome);
}
