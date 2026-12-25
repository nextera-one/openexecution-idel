// Policy Studio: what the policy would decide, without running anything.

import { planLine } from "../text/command-line.js";
import { apiFetch } from "./api.js";
import { $, input } from "./dom.js";
import { focusActiveInput } from "./input.js";
import { reviewBadge } from "./outcome.js";

const policyOpen = $("policy-open");
const policyDialog = $("policy-dialog");
const policyClose = $("policy-close");
const policyCommand = $("policy-command");
const policyEvaluate = $("policy-evaluate");
const policyResult = $("policy-result");

export function initPolicyStudio() {
  policyOpen?.addEventListener("click", openPolicyStudio);
  policyClose?.addEventListener("click", closePolicyStudio);
  policyDialog?.addEventListener("click", (event) => {
    if (event.target === policyDialog) closePolicyStudio();
  });
  policyDialog?.addEventListener("cancel", (event) => {
    event.preventDefault();
    closePolicyStudio();
  });
  policyEvaluate?.addEventListener("click", () => void evaluatePolicyCommand());
  policyCommand?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void evaluatePolicyCommand();
  });
}

function openPolicyStudio() {
  if (!policyDialog) return;
  if (policyCommand && !policyCommand.value.trim()) {
    policyCommand.value = input.value.trim() || "remove.folder name=dist recursive=true";
  }
  if (typeof policyDialog.showModal === "function") policyDialog.showModal();
  else policyDialog.setAttribute("open", "");
  policyCommand?.focus();
  policyCommand?.select();
}

function closePolicyStudio() {
  if (!policyDialog) return;
  if (typeof policyDialog.close === "function" && policyDialog.open) policyDialog.close();
  else policyDialog.removeAttribute("open");
  focusActiveInput();
}

async function evaluatePolicyCommand() {
  const command = String(policyCommand?.value || "").trim();
  if (!command || !policyResult) return;
  policyEvaluate.disabled = true;
  policyResult.textContent = "Evaluating without execution…";
  try {
    const response = await apiFetch("/api/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command }),
    });
    const preview = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(preview.error || `HTTP ${response.status}`);
    renderPolicySimulation(preview);
  } catch (error) {
    policyResult.textContent = `Evaluation failed: ${error?.message || String(error)}`;
  } finally {
    policyEvaluate.disabled = false;
  }
}

function renderPolicySimulation(preview) {
  if (!policyResult) return;
  policyResult.replaceChildren();
  const head = document.createElement("div");
  head.className = "policy-result-head";
  head.append(
    reviewBadge(preview.risk?.level || "LOW", `risk-${preview.risk?.level || "LOW"}`),
    reviewBadge(String(preview.decision?.action || "unknown").replaceAll("_", " "), "review-decision"),
  );
  const reason = document.createElement("span");
  reason.textContent = preview.decision?.reason || "No policy reason provided.";
  head.appendChild(reason);
  policyResult.appendChild(head);
  const translated = planLine(preview.plan);
  if (translated) {
    const code = document.createElement("code");
    code.textContent = translated;
    policyResult.appendChild(code);
  }
  const findings = preview.risk?.findings || [];
  if (findings.length) {
    const list = document.createElement("ul");
    for (const finding of findings) {
      const item = document.createElement("li");
      item.textContent = `[${finding.level}] ${finding.code}: ${finding.message}`;
      list.appendChild(item);
    }
    policyResult.appendChild(list);
  }
}
