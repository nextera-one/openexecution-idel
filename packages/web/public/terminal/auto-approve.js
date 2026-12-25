// Rules for approving AI commands without asking each time.

import { apiFetch } from "./api.js";
import { appendAskTurnEvent } from "./ask-context.js";
import { renderApprovalPrompt } from "./ask.js";
import { autoApproveInput, autoApprovePatternInput, autoApproveRiskButtons } from "./dom.js";
import { renderOutcome } from "./outcome.js";
import { line } from "./output.js";
import { storageGet, storageSet } from "./storage.js";

const AUTO_APPROVE_ENABLED_KEY = "idel.autoApprove.enabled";
const AUTO_APPROVE_PATTERNS_KEY = "idel.autoApprove.patterns";
const AUTO_APPROVE_RISK_KEY = "idel.autoApprove.maxRisk";
const AUTO_APPROVE_RISKS = new Set(["LOW", "MEDIUM"]);
const AUTO_APPROVE_RISK_ORDER = new Map([
  ["LOW", 1],
  ["MEDIUM", 2],
  ["HIGH", 3],
  ["CRITICAL", 4],
]);
const DEFAULT_AUTO_APPROVE_PATTERNS = ["list.*", "show.*", "explain.*", "check.*"].join("\n");
let autoApproveEnabled = false;
let autoApprovePatterns = DEFAULT_AUTO_APPROVE_PATTERNS;
let autoApproveMaxRisk = "LOW";

export function loadAutoApproveState() {
  autoApproveEnabled = storageGet(AUTO_APPROVE_ENABLED_KEY) === "true";
  const storedPatterns = storageGet(AUTO_APPROVE_PATTERNS_KEY);
  autoApprovePatterns = storedPatterns === null ? DEFAULT_AUTO_APPROVE_PATTERNS : String(storedPatterns);
  const storedRisk = String(storageGet(AUTO_APPROVE_RISK_KEY) || "").toUpperCase();
  autoApproveMaxRisk = AUTO_APPROVE_RISKS.has(storedRisk) ? storedRisk : "LOW";
  syncAutoApproveUi();
}

export function setAutoApproveEnabled(enabled, persist = true) {
  autoApproveEnabled = enabled === true;
  if (persist) storageSet(AUTO_APPROVE_ENABLED_KEY, String(autoApproveEnabled));
  syncAutoApproveUi();
}

export function setAutoApprovePatterns(patterns, persist = true) {
  autoApprovePatterns = String(patterns ?? "");
  if (persist) storageSet(AUTO_APPROVE_PATTERNS_KEY, autoApprovePatterns);
  syncAutoApproveUi();
}

export function setAutoApproveMaxRisk(risk, persist = true) {
  const next = String(risk || "").toUpperCase();
  autoApproveMaxRisk = AUTO_APPROVE_RISKS.has(next) ? next : "LOW";
  if (persist) storageSet(AUTO_APPROVE_RISK_KEY, autoApproveMaxRisk);
  syncAutoApproveUi();
}

function syncAutoApproveUi() {
  if (autoApproveInput) autoApproveInput.checked = autoApproveEnabled;
  if (autoApprovePatternInput && autoApprovePatternInput.value !== autoApprovePatterns) {
    autoApprovePatternInput.value = autoApprovePatterns;
  }
  for (const btn of autoApproveRiskButtons) {
    const active = btn.dataset.autoApproveRisk === autoApproveMaxRisk;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
}

function autoApproveDecision(data) {
  if (!autoApproveEnabled) return { approve: false, reason: "disabled" };
  const command = String(data?.command ?? "").trim();
  if (!data?.approvalId || !command) return { approve: false, reason: "missing approval request" };
  const outcome = data.outcome;
  const action = String(outcome?.decision?.action ?? "").toLowerCase();
  const result = String(outcome?.record?.result ?? "").toLowerCase();
  if (action === "block" || result === "blocked_before_execution") {
    return { approve: false, reason: "blocked by policy" };
  }
  if (result !== "dry_run") {
    return { approve: false, reason: `not auto-approved because result is ${result || "unknown"}` };
  }
  const risk = String(outcome?.risk?.level ?? "").toUpperCase();
  const riskValue = autoApproveRiskValue(risk);
  if (!risk || riskValue > autoApproveRiskValue(autoApproveMaxRisk)) {
    return { approve: false, reason: `risk ${risk || "unknown"} is above ${autoApproveMaxRisk}` };
  }
  const pattern = matchingAutoApprovePattern(command);
  if (!pattern) return { approve: false, reason: "command does not match auto-approve rules" };
  return { approve: true, reason: `${pattern}, ${risk}` };
}

export function maybeAutoApproveAgentRequest(data, askTurn, options = {}) {
  const decision = autoApproveDecision(data);
  if (!decision.approve) return false;
  const command = String(data.command ?? "").trim();
  line("↳ wants to run for REAL: " + command, "ask");
  if (data.outcome) renderOutcome(data.outcome);
  line(`↳ auto-approved: ${command} (${decision.reason})`, "ok");
  appendAskTurnEvent(askTurn, `Auto-approved: ${command} (${decision.reason})`);
  void sendAgentApproval(data, true).catch(() => {
    options.onFailure?.();
    line("(auto approval failed — choose manually)", "err");
    appendAskTurnEvent(askTurn, "Auto approval failed: " + command);
    renderApprovalPrompt(data, askTurn);
  });
  return true;
}

export function autoApproveRuleDecision(data) {
  const command = String(data?.command ?? "").replace(/\s+/g, " ").trim();
  if (!data?.approvalId || !command) return { allowed: false, reason: "missing approval request" };
  const outcome = data.outcome;
  const action = String(outcome?.decision?.action ?? "").toLowerCase();
  const result = String(outcome?.record?.result ?? "").toLowerCase();
  if (action === "block" || result === "blocked_before_execution") {
    return { allowed: false, reason: "blocked by policy" };
  }
  if (result !== "dry_run") {
    return { allowed: false, reason: "needs a clean dry-run first" };
  }
  const risk = String(outcome?.risk?.level ?? "").toUpperCase();
  if (!risk || autoApproveRiskValue(risk) > autoApproveRiskValue("LOW")) {
    return { allowed: false, reason: `only LOW risk commands can be added here; this is ${risk || "unknown"}` };
  }
  return { allowed: true, command, pattern: command, risk };
}

export function appendAutoApproveRule(pattern) {
  const nextPattern = String(pattern ?? "").replace(/\s+/g, " ").trim();
  if (!nextPattern) return { added: false, pattern: "" };
  const exists = autoApprovePatternList().some((item) => item.toLowerCase() === nextPattern.toLowerCase());
  if (!exists) {
    const current = String(autoApprovePatterns ?? "").trimEnd();
    setAutoApprovePatterns(current ? `${current}\n${nextPattern}` : nextPattern);
  }
  setAutoApproveEnabled(true);
  return { added: !exists, pattern: nextPattern };
}

function autoApproveRiskValue(risk) {
  return AUTO_APPROVE_RISK_ORDER.get(String(risk || "").toUpperCase()) ?? Number.POSITIVE_INFINITY;
}

function autoApprovePatternList() {
  return String(autoApprovePatterns ?? "")
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter((item) => item && !item.startsWith("#"));
}

function matchingAutoApprovePattern(command) {
  const commandId = autoApproveCommandId(command);
  return autoApprovePatternList().find((pattern) => {
    const re = globPatternRegex(pattern);
    return re.test(commandId) || re.test(command);
  }) ?? "";
}

function autoApproveCommandId(command) {
  const text = String(command ?? "").trim().replace(/^idel>\s*/i, "");
  return text.split(/\s+/, 1)[0] ?? "";
}

function globPatternRegex(pattern) {
  let body = "";
  for (const ch of String(pattern ?? "")) {
    if (ch === "*") body += ".*";
    else if (ch === "?") body += ".";
    else if ("\\^$+?.()|{}[]".includes(ch)) body += `\\${ch}`;
    else body += ch;
  }
  return new RegExp(`^${body}$`, "i");
}

export async function sendAgentApproval(data, approve) {
  const res = await apiFetch("/api/agent/approve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approvalId: data.approvalId, approve }),
  });
  if (!res.ok) throw new Error(`approval failed with HTTP ${res.status}`);
}
