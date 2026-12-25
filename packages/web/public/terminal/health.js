// Server status, and what this server allows.

import { probeAgentAvailability, setAgentAvailability, setAiProviderCatalog } from "./ai-setup.js";
import { apiFetch, currentApiLabel } from "./api.js";
import { $, nativeSessionsOpen, newNativeTerminalBtn } from "./dom.js";
import { setServerPlatform } from "./platform.js";
import { shared } from "./state.js";

const statusEl = $("status");

export function setNativeAvailability(available) {
  shared.nativeAvailable = available;
  for (const btn of [newNativeTerminalBtn, nativeSessionsOpen]) {
    if (!btn) continue;
    btn.disabled = !available;
    btn.classList.toggle("unavailable", !available);
    btn.setAttribute("aria-disabled", String(!available));
    btn.title = available
      ? btn === nativeSessionsOpen ? "Manage native shell sessions" : "New native shell"
      : "Native shell tabs are disabled on this server.";
  }
}

export async function fetchHealth() {
  const res = await apiFetch("/api/health");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data?.ok) throw new Error("health check failed");
  shared.nativeAuditFailures = Number(data.nativeAudit?.failures) || 0;
  return data;
}

export async function refreshServerHealth() {
  let sawHealthAgentStatus = false;
  try {
    const d = await fetchHealth();
    shared.serverOnline = true;
    statusEl.textContent = `● ${shared.apiBaseUrl ? "connected" : "online"} · idel ${d.version ?? ""}`;
    statusEl.title = currentApiLabel();
    statusEl.classList.remove("offline");
    statusEl.classList.add("online");
    if (Object.prototype.hasOwnProperty.call(d, "platform")) setServerPlatform(d.platform);
    if (Object.prototype.hasOwnProperty.call(d, "agentAvailable")) {
      sawHealthAgentStatus = true;
      setAgentAvailability(d.agentAvailable !== false);
    }
    if (Object.prototype.hasOwnProperty.call(d, "agentProviders")) {
      setAiProviderCatalog(d.agentProviders, d.agentProvider);
    }
    if (Object.prototype.hasOwnProperty.call(d, "nativeAvailable")) {
      setNativeAvailability(d.nativeAvailable !== false);
    }
  } catch (err) {
    shared.serverOnline = false;
    statusEl.textContent = shared.apiBaseUrl
      ? `○ remote offline · ${currentApiLabel()}`
      : "○ offline — start `idel serve --static …`";
    statusEl.title = err?.message ?? currentApiLabel();
    statusEl.classList.remove("online");
    statusEl.classList.add("offline");
    setAgentAvailability(false);
    setNativeAvailability(false);
    throw err;
  }
  // Probe whether the AI console is wired on older servers that do not
  // expose health.agentAvailable yet.
  if (!sawHealthAgentStatus) await probeAgentAvailability();
}
