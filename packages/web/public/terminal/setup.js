// The first-run checklist.

import { openClaudeSetupDialog } from "./ai-setup.js";
import { loadDictionary, openDictionary } from "./dictionary.js";
import { $ } from "./dom.js";
import { focusActiveInput } from "./input.js";
import { serverPlatformLabel } from "./platform.js";
import { shared } from "./state.js";
import { storageSet } from "./storage.js";
import { openWorkflowDialog, readWorkflows } from "./workflows.js";

const setupDialog = $("setup-check-dialog");
const setupOpen = $("setup-open");
const setupClose = $("setup-close");
const setupChecks = $("setup-checks");
const setupDismiss = $("setup-dismiss");
const setupOpenDictionary = $("setup-open-dictionary");
const setupOpenWorkflows = $("setup-open-workflows");
const setupOpenAi = $("setup-open-ai");
export const SETUP_DISMISSED_KEY = "idel.setup.dismissed";

export function initSetupChecklist() {
  setupOpen?.addEventListener("click", () => void openSetupChecklist());
  setupClose?.addEventListener("click", closeSetupChecklist);
  setupDialog?.addEventListener("click", (e) => {
    if (e.target === setupDialog) closeSetupChecklist();
  });
  setupDismiss?.addEventListener("click", () => {
    storageSet(SETUP_DISMISSED_KEY, "true");
    closeSetupChecklist();
  });
  setupOpenDictionary?.addEventListener("click", () => {
    closeSetupChecklist();
    void openDictionary();
  });
  setupOpenWorkflows?.addEventListener("click", () => {
    closeSetupChecklist();
    openWorkflowDialog();
  });
  setupOpenAi?.addEventListener("click", () => {
    closeSetupChecklist();
    openClaudeSetupDialog();
  });
}

export async function openSetupChecklist() {
  if (!setupDialog) return;
  await loadDictionary();
  renderSetupChecklist();
  if (typeof setupDialog.showModal === "function") setupDialog.showModal();
  else setupDialog.setAttribute("open", "");
}

function closeSetupChecklist() {
  if (!setupDialog) return;
  if (typeof setupDialog.close === "function" && setupDialog.open) setupDialog.close();
  else setupDialog.removeAttribute("open");
  focusActiveInput();
}

export function renderSetupChecklist() {
  if (!setupChecks) return;
  const packagePack = shared.dictionaryEntries.some((entry) => /\.apt\.|\.brew\.|\.winget\./.test(entry.id));
  const workflows = readWorkflows();
  const checks = [
    setupCheck("Server", shared.serverOnline, shared.serverOnline ? "Local runtime is reachable." : "Start idel serve or scripts/run-ui.sh."),
    setupCheck("Operating system", Boolean(shared.serverPlatform), serverPlatformLabel()),
    setupCheck("Registry", shared.registryCommandCount > 0, shared.registryCommandCount ? `${shared.registryCommandCount} commands loaded.` : "Registry is not loaded yet."),
    setupCheck("Package commands", packagePack, packagePack ? "Curated package-manager commands are available." : "Package-manager commands are not loaded."),
    setupCheck("Native shell", shared.nativeAvailable, shared.nativeAvailable ? "Native shell tabs are available." : "Native shell tabs are disabled.", "warn"),
    setupCheck("AI provider (optional)", shared.agentAvailable, shared.agentAvailable ? "Ask AI is ready." : "IDEL commands work without AI. Configure a provider to use Ask AI.", "warn"),
    setupCheck("Native audit", shared.nativeAuditFailures === 0, shared.nativeAuditFailures ? `${shared.nativeAuditFailures} native lifecycle event(s) could not be recorded. Restart after repairing audit storage.` : "No native audit failures reported."),
    setupCheck("Saved workflows", workflows.length > 0, workflows.length ? `${workflows.length} workflow(s) saved.` : "No workflows saved yet.", "warn"),
  ];
  setupChecks.innerHTML = "";
  for (const check of checks) setupChecks.appendChild(setupCheckNode(check));
}

function setupCheck(title, ok, detail, fallbackState = "fail") {
  return { title, detail, state: ok ? "ok" : fallbackState };
}

function setupCheckNode(check) {
  const item = document.createElement("article");
  item.className = `setup-check ${check.state}`;
  const head = document.createElement("div");
  head.className = "setup-check-title";
  const title = document.createElement("span");
  title.textContent = check.title;
  const state = document.createElement("span");
  state.className = "setup-check-state";
  state.textContent = check.state;
  head.append(title, state);
  const detail = document.createElement("div");
  detail.className = "setup-check-detail";
  detail.textContent = check.detail;
  item.append(head, detail);
  return item;
}
