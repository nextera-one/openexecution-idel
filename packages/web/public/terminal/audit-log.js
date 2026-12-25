// The audit log side panel.

import { apiFetch } from "./api.js";
import { $ } from "./dom.js";

const logsEl = $("logs");
const auditFilter = $("audit-filter");
const auditVerifyStatus = $("audit-verify-status");
let auditRecords = [];

export async function refreshLogs() {
  try {
    const res = await apiFetch("/api/logs?limit=20");
    if (!res.ok) return;
    auditRecords = (await res.json()).reverse();
    renderAuditRecords();
  } catch {
    /* logs are best-effort */
  }
}

function renderAuditRecords() {
  if (!logsEl) return;
  const filter = auditFilter?.value || "all";
  const records = auditRecords.filter((record) => {
    if (filter === "attention") {
      return record.risk === "HIGH" || record.risk === "CRITICAL" ||
        ["started", "failed", "blocked_before_execution", "approval_required"].includes(record.result);
    }
    if (filter === "agent") return record.source === "agent";
    if (filter === "writes") return record.dryRun === false && record.result === "success";
    return true;
  });
  logsEl.replaceChildren();
  if (!records.length) {
    const empty = document.createElement("p");
    empty.className = "audit-empty";
    empty.textContent = auditRecords.length ? "No records match this filter." : "No audit records yet.";
    logsEl.appendChild(empty);
    return;
  }
  for (const record of records) logsEl.appendChild(auditRecordNode(record));
}

function auditRecordNode(record) {
  const details = document.createElement("details");
  details.className = "log-rec";
  const summary = document.createElement("summary");
  const command = document.createElement("span");
  command.className = "lr-cmd";
  command.textContent = formatAuditCommand(record);
  const meta = document.createElement("span");
  meta.className = "lr-meta";
  const risk = document.createElement("span");
  risk.className = `risk-${record.risk}`;
  risk.textContent = record.risk;
  const source = document.createElement("span");
  source.className = record.source === "agent" ? "log-src-agent" : "";
  source.textContent = record.source;
  meta.append(risk, ` · ${record.policyDecision} · ${record.result === "started" ? "started, no outcome yet" : record.result} · `, source);
  summary.append(command, meta);

  const body = document.createElement("dl");
  body.className = "audit-detail";
  const fields = [
    ["Time", formatAuditTime(record.timestamp)],
    ["Working directory", record.cwd],
    ["Parameters", JSON.stringify(record.ast?.params || {})],
    ["Policy", record.policyReason],
    ["Adapter", record.adapter || "none"],
    ["Duration", Number.isFinite(record.durationMs) ? `${record.durationMs} ms` : "—"],
  ];
  for (const [label, value] of fields) {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = String(value || "—");
    body.append(term, description);
  }
  details.append(summary, body);
  return details;
}

function formatAuditCommand(record) {
  const params = Object.entries(record.ast?.params || {})
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(" ");
  return `${record.command || record.ast?.command || "command"}${params ? ` ${params}` : ""}`;
}

function formatAuditTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? String(value || "—") : date.toLocaleString();
}

async function verifyAuditLog() {
  if (!auditVerifyStatus) return;
  auditVerifyStatus.textContent = "Verifying…";
  try {
    const response = await apiFetch("/api/logs/verify");
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok !== true) {
      auditVerifyStatus.textContent = `Integrity failed${result.error ? `: ${result.error}` : ""}`;
      auditVerifyStatus.className = "err";
      return;
    }
    const count = result.records ?? result.recordCount ?? 0;
    auditVerifyStatus.textContent =
      `Verified · ${count} record${count === 1 ? "" : "s"}${result.anchor?.ok ? " · matches external copy" : ""}`;
    auditVerifyStatus.className = "ok";
  } catch {
    auditVerifyStatus.textContent = "Verification unavailable";
    auditVerifyStatus.className = "err";
  }
}

export function initAuditLog() {
  $("refresh-logs").addEventListener("click", refreshLogs);
  $("verify-logs")?.addEventListener("click", () => void verifyAuditLog());
  auditFilter?.addEventListener("change", renderAuditRecords);
}
