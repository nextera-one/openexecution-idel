// Result cards, and approving a command the policy holds back.

import { apiFetch } from "./api.js";
import { refreshLogs } from "./audit-log.js";
import { announceTerminal, html, line } from "./output.js";
import { shared } from "./state.js";

/** The platform command an outcome maps to (the "original command" preview). */
export function translateLine(o) {
  const plan = o.plan;
  if (!plan) return "";
  if (plan.command === "@node") return plan.describe || "";
  return plan.command + (plan.argv?.length ? " " + plan.argv.join(" ") : "");
}

/** Render an execution review card with the decision evidence kept together. */
export function renderOutcome(o) {
  if (!o || !o.record) return;
  const wrap = document.createElement("div");
  const risk = ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(o.risk?.level)
    ? o.risk.level
    : "LOW";
  const result = String(o.record.result || "unknown");
  wrap.className = `line execution-review review-${risk.toLowerCase()}`;

  const header = document.createElement("div");
  header.className = "execution-review-head";
  const title = document.createElement("strong");
  title.textContent = o.record.command || "Execution result";
  const badges = document.createElement("span");
  badges.className = "execution-review-badges";
  badges.append(
    reviewBadge(risk, `risk-${risk}`),
    reviewBadge(String(o.decision?.action || "unknown").replaceAll("_", " "), "review-decision"),
    reviewBadge(result.replaceAll("_", " "), `review-result-${result}`),
  );
  header.append(title, badges);
  wrap.appendChild(header);

  const translated = translateLine(o);
  if (translated) {
    const tl = document.createElement("div");
    tl.className = "execution-translation";
    tl.textContent = translated;
    wrap.appendChild(tl);
  }

  const resLine = document.createElement("div");
  resLine.className = `execution-result ${
    result === "blocked_before_execution" || result === "failed" ? "err" :
      result === "success" || result === "dry_run" ? "ok" : ""
  }`;
  resLine.textContent = describeResult(result);
  wrap.appendChild(resLine);

  const evidence = document.createElement("details");
  evidence.className = "execution-evidence";
  evidence.open = risk === "HIGH" || risk === "CRITICAL" || result === "blocked_before_execution";
  const summary = document.createElement("summary");
  summary.textContent = "Why this decision";
  evidence.appendChild(summary);
  const reason = document.createElement("p");
  reason.textContent = o.decision?.reason || "No additional policy reason was provided.";
  evidence.appendChild(reason);
  for (const finding of o.risk?.findings ?? []) {
    const item = document.createElement("p");
    item.className = "execution-finding";
    item.textContent = `[${finding.level}] ${finding.code}: ${finding.message}`;
    evidence.appendChild(item);
  }
  if (typeof o.record.affectedPathsEstimate === "number") {
    const affected = document.createElement("p");
    affected.textContent = `Affected paths (estimate): ${o.record.affectedPathsEstimate}`;
    evidence.appendChild(affected);
  }
  wrap.appendChild(evidence);

  const out = o.result;
  if (out) {
    for (const [value, className] of [
      [out.stdout, out.simulated ? "muted" : "text"],
      [out.stderr, "err"],
    ]) {
      if (!value?.trim()) continue;
      const output = document.createElement("pre");
      output.className = `execution-output ${className}`;
      output.textContent = value.replace(/\n$/, "");
      wrap.appendChild(output);
    }
  }
  html(wrap);
  announceTerminal(`${o.record.command}. ${describeResult(result)}`);
}

export function reviewBadge(text, className) {
  const badge = document.createElement("span");
  badge.className = `execution-badge ${className}`;
  badge.textContent = text;
  return badge;
}

export function renderCommandApprovalPrompt(command, outcome) {
  const approvalCommand = String(outcome?.record?.command || command || "").trim();
  const approvalId = String(outcome?.approvalId || "");
  if (!approvalCommand || !approvalId || outcome?.record?.result !== "approval_required") return;
  const card = document.createElement("div");
  shared.pendingCommandApprovalCount += 1;
  card.className = "line approval";
  const q = document.createElement("span");
  q.textContent = "Approve this command? ";
  const yes = document.createElement("button");
  yes.className = "appr-btn yes";
  yes.textContent = "Approve";
  yes.title = "Run this command for real";
  const no = document.createElement("button");
  no.className = "appr-btn no";
  no.textContent = "Decline";
  no.title = "Record a refusal without running";
  let settled = false;
  const decide = async (approve) => {
    if (settled) return;
    settled = true;
    shared.pendingCommandApprovalCount = Math.max(0, shared.pendingCommandApprovalCount - 1);
    yes.disabled = no.disabled = true;
    card.classList.add("decided");
    q.textContent = approve ? "Approved — running… " : "Declined. ";
    try {
      await runApprovedIdel(approvalId, approve);
    } catch (err) {
      line("Approval failed: " + (err?.message ?? String(err)), "err");
    }
  };
  yes.addEventListener("click", () => void decide(true));
  no.addEventListener("click", () => void decide(false));
  card.append(q, yes, no);
  html(card);
}

async function runApprovedIdel(approvalId, approve) {
  const res = await apiFetch("/api/run/approve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approvalId, approve }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  renderOutcome(data);
  void refreshLogs();
}

function describeResult(r) {
  switch (r) {
    case "success":
      return "✓ executed.";
    case "dry_run":
      return "dry run. No files were changed.";
    case "blocked_before_execution":
      return "BLOCKED. No files were changed.";
    case "approval_required":
      return "approval required — re-run with confirmation.";
    case "failed":
      return "failed.";
    default:
      return String(r ?? "");
  }
}

export function outcomeSucceeded(outcome) {
  const result = outcome?.record?.result;
  return result === "success" || result === "dry_run";
}
