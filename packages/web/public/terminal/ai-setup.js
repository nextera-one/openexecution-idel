// Choosing and configuring an AI provider.

import { apiFetch } from "./api.js";
import { $, modeAskBtn } from "./dom.js";
import { fetchHealth, setNativeAvailability } from "./health.js";
import { activateAskMode, setMode } from "./input.js";
import { setServerPlatform } from "./platform.js";
import { renderSetupChecklist } from "./setup.js";
import { shared } from "./state.js";
import { storageGet, storageRemove, storageSet } from "./storage.js";

const claudeSetupDialog = $("claude-setup-dialog");
const claudeSetupClose = $("claude-setup-close");
const claudeSetupCheck = $("claude-setup-check");
const claudeSetupStatus = $("claude-setup-status");
const aiProviderSelect = $("ai-provider-select");
const aiProviderItems = Array.from(document.querySelectorAll("[data-ai-provider]"));
const aiKeyForm = $("ai-key-form");
const aiKeyProvider = $("ai-key-provider");
const aiApiKey = $("ai-api-key");
const aiKeyVisibility = $("ai-key-visibility");
const aiKeyConnect = $("ai-key-connect");
let agentStatusKnown = false;
let configuredAiProviders = [];
let switchToAskAfterSetup = false;
const AI_PROVIDER_KEY = "idel.ai.provider";
const AI_PROVIDER_LABELS = {
  cli: "Claude Code subscription",
  api: "Anthropic Claude API",
  openai: "OpenAI API",
  gemini: "Google Gemini API",
};

export function initClaudeSetupDialog() {
  claudeSetupClose?.addEventListener("click", closeClaudeSetupDialog);
  claudeSetupDialog?.addEventListener("click", (e) => {
    if (e.target === claudeSetupDialog) closeClaudeSetupDialog();
  });
  claudeSetupCheck?.addEventListener("click", () => void checkClaudeSetup());
  aiProviderSelect?.addEventListener("change", () => {
    selectAiProvider(aiProviderSelect.value);
    setClaudeSetupStatus(shared.activeAiProvider
      ? `${AI_PROVIDER_LABELS[shared.activeAiProvider] ?? shared.activeAiProvider} selected for new requests.`
      : "No AI provider is configured on this server.");
  });
  aiApiKey?.addEventListener("input", syncAiKeyForm);
  aiKeyVisibility?.addEventListener("click", toggleAiKeyVisibility);
  aiKeyForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    void configureAiProviderFromDialog();
  });
  syncAiKeyForm();
}

function syncAiKeyForm() {
  if (aiKeyConnect) aiKeyConnect.disabled = !String(aiApiKey?.value ?? "").trim();
}

function toggleAiKeyVisibility() {
  if (!aiApiKey || !aiKeyVisibility) return;
  const show = aiApiKey.type === "password";
  aiApiKey.type = show ? "text" : "password";
  aiKeyVisibility.textContent = show ? "Hide" : "Show";
  aiKeyVisibility.setAttribute("aria-pressed", String(show));
  aiApiKey.focus();
}

function resetAiKeyField() {
  if (aiApiKey) {
    aiApiKey.value = "";
    aiApiKey.type = "password";
  }
  if (aiKeyVisibility) {
    aiKeyVisibility.textContent = "Show";
    aiKeyVisibility.setAttribute("aria-pressed", "false");
  }
  syncAiKeyForm();
}

async function configureAiProviderFromDialog() {
  const provider = String(aiKeyProvider?.value ?? "").trim();
  const apiKey = String(aiApiKey?.value ?? "").trim();
  if (!provider || !apiKey || !aiKeyConnect) return;
  const providerLabel = AI_PROVIDER_LABELS[provider] ?? provider;
  aiKeyConnect.disabled = true;
  aiKeyConnect.textContent = "Connecting…";
  setClaudeSetupStatus(`Connecting ${providerLabel} to this IDEL session…`);
  resetAiKeyField();
  try {
    const res = await apiFetch("/api/agent/configure", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider, apiKey }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    setAgentAvailability(true);
    setAiProviderCatalog(data.agentProviders, data.agentProvider);
    selectAiProvider(provider);
    renderSetupChecklist();
    setClaudeSetupStatus(`${providerLabel} connected for this session. The key will be verified on the first request.`);
  } catch (err) {
    setClaudeSetupStatus(`Could not connect ${providerLabel}: ${err?.message ?? "request failed"}`);
  } finally {
    aiKeyConnect.textContent = "Connect provider";
    syncAiKeyForm();
  }
}

export function openClaudeSetupDialog({ switchToAsk = false, message = "" } = {}) {
  switchToAskAfterSetup = switchToAsk;
  syncAiProviderUi();
  const providerLabel = AI_PROVIDER_LABELS[shared.activeAiProvider] ?? shared.activeAiProvider;
  setClaudeSetupStatus(message || (providerLabel
    ? `Ready · ${providerLabel}`
    : "Ask AI is not configured on this server."));
  if (!claudeSetupDialog) return;
  if (typeof claudeSetupDialog.showModal === "function") claudeSetupDialog.showModal();
  else claudeSetupDialog.setAttribute("open", "");
}

function closeClaudeSetupDialog() {
  switchToAskAfterSetup = false;
  resetAiKeyField();
  if (!claudeSetupDialog) return;
  if (typeof claudeSetupDialog.close === "function" && claudeSetupDialog.open) claudeSetupDialog.close();
  else claudeSetupDialog.removeAttribute("open");
}

function setClaudeSetupStatus(message) {
  if (claudeSetupStatus) claudeSetupStatus.textContent = message;
}

async function checkClaudeSetup() {
  if (claudeSetupCheck) claudeSetupCheck.disabled = true;
  setClaudeSetupStatus("Checking this IDEL server...");
  try {
    const available = await refreshAgentAvailability();
    if (available) {
      const shouldSwitchToAsk = switchToAskAfterSetup;
      const providerLabel = AI_PROVIDER_LABELS[shared.activeAiProvider] ?? shared.activeAiProvider;
      setClaudeSetupStatus(providerLabel ? `Ask AI is ready · ${providerLabel}` : "Ask AI is ready.");
      closeClaudeSetupDialog();
      if (shouldSwitchToAsk) activateAskMode();
    } else {
      setClaudeSetupStatus("Still not configured. Restart after configuring Claude Code, Anthropic, OpenAI, or Gemini.");
    }
  } finally {
    if (claudeSetupCheck) claudeSetupCheck.disabled = false;
  }
}

export function setAgentAvailability(available) {
  agentStatusKnown = true;
  shared.agentAvailable = available;
  modeAskBtn.disabled = false;
  modeAskBtn.classList.toggle("unavailable", !available);
  // The button opens setup when no provider is configured, so it remains actionable.
  modeAskBtn.removeAttribute("aria-disabled");
  modeAskBtn.setAttribute("aria-label", available ? "Ask AI" : "Set up Ask AI");
  modeAskBtn.title = available
    ? "Ask AI in natural language"
    : "Ask AI is not set up. Click for setup instructions.";
  if (!available && shared.mode === "ask") setMode("idel", { suppressSetup: true });
}

export function setAiProviderCatalog(providers, serverDefault = "") {
  configuredAiProviders = Array.isArray(providers)
    ? providers.filter((id) => typeof id === "string" && AI_PROVIDER_LABELS[id])
    : [];
  const saved = storageGet(AI_PROVIDER_KEY) || "";
  shared.activeAiProvider = configuredAiProviders.includes(saved)
    ? saved
    : configuredAiProviders.includes(serverDefault)
      ? serverDefault
      : configuredAiProviders[0] || "";
  if (shared.activeAiProvider) storageSet(AI_PROVIDER_KEY, shared.activeAiProvider);
  else storageRemove(AI_PROVIDER_KEY);
  syncAiProviderUi();
}

function selectAiProvider(provider) {
  shared.activeAiProvider = configuredAiProviders.includes(provider) ? provider : "";
  if (shared.activeAiProvider) storageSet(AI_PROVIDER_KEY, shared.activeAiProvider);
  else storageRemove(AI_PROVIDER_KEY);
  syncAiProviderUi();
}

function syncAiProviderUi() {
  if (aiProviderSelect) {
    aiProviderSelect.replaceChildren();
    if (!configuredAiProviders.length) {
      aiProviderSelect.add(new Option("No configured provider", ""));
      aiProviderSelect.disabled = true;
    } else {
      for (const id of configuredAiProviders) {
        aiProviderSelect.add(new Option(AI_PROVIDER_LABELS[id] ?? id, id));
      }
      aiProviderSelect.disabled = false;
      aiProviderSelect.value = shared.activeAiProvider;
    }
  }
  for (const item of aiProviderItems) {
    const id = item.dataset.aiProvider;
    const configured = configuredAiProviders.includes(id);
    item.classList.toggle("configured", configured);
    const status = item.querySelector("em");
    if (status) status.textContent = configured
      ? id === shared.activeAiProvider ? "Selected" : "Ready"
      : "Not configured";
  }
}

export function askClaudeUnavailable() {
  return agentStatusKnown && !shared.agentAvailable;
}

async function refreshAgentAvailability() {
  try {
    const d = await fetchHealth();
    if (Object.prototype.hasOwnProperty.call(d, "agentAvailable")) {
      shared.serverOnline = true;
      if (Object.prototype.hasOwnProperty.call(d, "platform")) setServerPlatform(d.platform);
      if (Object.prototype.hasOwnProperty.call(d, "nativeAvailable")) {
        setNativeAvailability(d.nativeAvailable !== false);
      }
      setAgentAvailability(d.agentAvailable !== false);
      if (Object.prototype.hasOwnProperty.call(d, "agentProviders")) {
        setAiProviderCatalog(d.agentProviders, d.agentProvider);
      }
      renderSetupChecklist();
      return shared.agentAvailable;
    }
  } catch {
    return shared.agentAvailable;
  }
  return await probeAgentAvailability();
}

export async function probeAgentAvailability() {
  try {
    const probe = await apiFetch("/api/agent/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ intent: "" }),
    });
    if (probe.body?.cancel) await probe.body.cancel().catch(() => undefined);
    if (probe.status === 501) {
      setAgentAvailability(false);
      return false;
    }
    if (probe.ok) {
      setAgentAvailability(true);
      return true;
    }
  } catch {
    /* keep the last known state */
  }
  return shared.agentAvailable;
}
