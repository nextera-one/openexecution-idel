// Rules for approving AI commands without asking each time.

import { addRule, autoApproval, defaultApprovalPatterns, ruleFor, ruleProblem } from "../text/approval-rules.js";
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
let autoApproveEnabled = false;
let autoApprovePatterns = defaultApprovalPatterns;
let autoApproveMaxRisk = "LOW";

export function loadAutoApproveState() {
  autoApproveEnabled = storageGet(AUTO_APPROVE_ENABLED_KEY) === "true";
  const storedPatterns = storageGet(AUTO_APPROVE_PATTERNS_KEY);
  autoApprovePatterns = storedPatterns === null ? defaultApprovalPatterns : String(storedPatterns);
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

export function maybeAutoApproveAgentRequest(data, askTurn, options = {}) {
  const reason = autoApproval(data, { enabled: autoApproveEnabled, patterns: autoApprovePatterns, maxRisk: autoApproveMaxRisk });
  if (!reason) return false;
  const command = String(data.command ?? "").trim();
  line("↳ wants to run for REAL: " + command, "ask");
  if (data.outcome) renderOutcome(data.outcome);
  line(`↳ auto-approved: ${command} (${reason})`, "ok");
  appendAskTurnEvent(askTurn, `Auto-approved: ${command} (${reason})`);
  void sendAgentApproval(data, true).catch(() => {
    options.onFailure?.();
    line("(auto approval failed — choose manually)", "err");
    appendAskTurnEvent(askTurn, "Auto approval failed: " + command);
    renderApprovalPrompt(data, askTurn);
  });
  return true;
}

/** Whether "Auto approve" may be offered for a request, and the rule it would add. */
export function autoApproveRuleDecision(data) {
  const reason = ruleProblem(data);
  return reason ? { allowed: false, reason } : { allowed: true, pattern: ruleFor(data.command) };
}

export function appendAutoApproveRule(pattern) {
  const next = addRule(autoApprovePatterns, pattern);
  const added = next !== autoApprovePatterns;
  if (added) setAutoApprovePatterns(next);
  setAutoApproveEnabled(true);
  return { added, pattern };
}

export async function sendAgentApproval(data, approve) {
  const res = await apiFetch("/api/agent/approve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approvalId: data.approvalId, approve }),
  });
  if (!res.ok) throw new Error(`approval failed with HTTP ${res.status}`);
}
