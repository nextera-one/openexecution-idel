// learn.cli: turning an installed program into IDEL commands.

import { apiFetch } from "./api.js";
import { refreshLogs } from "./audit-log.js";
import { parseLearnCommand } from "../text/command-line.js";
import { invalidateDictionary } from "./dictionary.js";
import { line } from "./output.js";

export async function runLearnCommand(command) {
  const parsed = parseLearnCommand(command);
  line("idel> " + command, "cmd");
  if (!parsed?.cli) {
    line("Usage: learn <cli> [--write]  or  learn.cli cli=<cli> write=true", "err");
    return;
  }
  line(`Introspecting "${parsed.cli}" and drafting IDEL commands...`, "muted");
  try {
    const res = await apiFetch("/api/learn", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cli: parsed.cli, write: parsed.write }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      line("Learn error: " + (body.error ?? `HTTP ${res.status}`), "err");
      return;
    }
    renderLearnResult(body);
  } catch (err) {
    line("Learn error: " + (err?.message ?? String(err)), "err");
  } finally {
    void refreshLogs();
  }
}

function renderLearnResult(result) {
  const accepted = Number(result.accepted ?? 0);
  const rejected = Number(result.rejected ?? 0);
  line(`Learned ${result.cli ?? ""}  (${accepted} accepted, ${rejected} rejected)`, "text");
  for (const cmd of result.commands ?? []) {
    const mark = cmd.accepted ? "✓" : "✗";
    const cls = cmd.accepted ? "ok" : "err";
    const risk = cmd.risk ? ` [${cmd.risk}]` : "";
    line(`  ${mark} ${cmd.id}${risk}  ${cmd.summary ?? (cmd.errors ?? []).join("; ")}`, cls);
    for (const failure of cmd.verification?.failures ?? []) {
      line(`      · ${failure}`, "err");
    }
  }
  if (result.path) {
    invalidateDictionary();
    line(`wrote and loaded ${accepted} learned command(s) from ${result.path}`, "ok");
  } else if (accepted > 0) {
    line(`Preview only. Re-run with --write to save ${accepted} command(s).`, "muted");
  } else {
    line("Nothing valid to learn; no defs written.", "err");
  }
}
