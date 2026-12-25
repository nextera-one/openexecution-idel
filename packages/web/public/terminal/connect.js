// Connecting this page to another IDEL server.

import { normalizeApiBase } from "../api-client.js";
import { currentApiLabel } from "./api.js";
import { refreshLogs } from "./audit-log.js";
import { clipboardCopyBlocked, writeClipboardText } from "./clipboard.js";
import { loadDictionary } from "./dictionary.js";
import { $ } from "./dom.js";
import { fetchHealth, refreshServerHealth } from "./health.js";
import { line } from "./output.js";
import { shared } from "./state.js";
import { API_BASE_KEY, storageRemove, storageSet } from "./storage.js";

const connectOpen = $("connect-open");
const connectDialog = $("connect-dialog");
const connectClose = $("connect-close");
const connectUrl = $("connect-url");
const connectToken = $("connect-token");
const connectHost = $("connect-host");
const connectUser = $("connect-user");
const connectLocalPort = $("connect-local-port");
const connectRemotePort = $("connect-remote-port");
const connectSshCommand = $("connect-ssh-command");
const connectCopySsh = $("connect-copy-ssh");
const connectReset = $("connect-reset");
const connectTest = $("connect-test");
const connectApply = $("connect-apply");
const connectStatus = $("connect-status");

export function initConnectDialog() {
  connectOpen?.addEventListener("click", openConnectDialog);
  connectClose?.addEventListener("click", closeConnectDialog);
  connectDialog?.addEventListener("click", (e) => {
    if (e.target === connectDialog) closeConnectDialog();
  });
  connectDialog?.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeConnectDialog();
  });
  for (const el of [connectHost, connectUser, connectLocalPort, connectRemotePort]) {
    el?.addEventListener("input", updateConnectSshCommand);
  }
  connectLocalPort?.addEventListener("input", updateConnectUrlFromPorts);
  connectApply?.addEventListener("click", () => void applyConnectDialog());
  connectTest?.addEventListener("click", () => void testConnectDialog());
  connectReset?.addEventListener("click", () => void resetConnectDialog());
  connectCopySsh?.addEventListener("click", () => void copyConnectSsh());
}

function openConnectDialog() {
  if (!connectDialog) return;
  if (connectUrl) connectUrl.value = shared.apiBaseUrl || location.origin;
  if (connectToken) connectToken.value = shared.apiBaseUrl ? shared.remoteApiAuthToken : "";
  if (connectLocalPort && !connectLocalPort.value) connectLocalPort.value = "8787";
  if (connectRemotePort && !connectRemotePort.value) connectRemotePort.value = "7878";
  setConnectStatus(`Current: ${currentApiLabel()}`, "");
  updateConnectSshCommand();
  if (typeof connectDialog.showModal === "function") connectDialog.showModal();
  else connectDialog.setAttribute("open", "");
  connectUrl?.focus();
}

function closeConnectDialog() {
  if (!connectDialog) return;
  if (typeof connectDialog.close === "function" && connectDialog.open) connectDialog.close();
  else connectDialog.removeAttribute("open");
}

async function applyConnectDialog() {
  const base = normalizeApiBase(connectUrl?.value ?? "");
  if (base === null) {
    setConnectStatus("Invalid server URL.", "err");
    return;
  }
  const previous = shared.apiBaseUrl;
  const previousToken = shared.remoteApiAuthToken;
  shared.apiBaseUrl = base;
  shared.remoteApiAuthToken = base ? String(connectToken?.value ?? "").trim() : "";
  if (shared.apiBaseUrl) storageSet(API_BASE_KEY, shared.apiBaseUrl);
  else storageRemove(API_BASE_KEY);
  try {
    await refreshServerHealth({ suppressSetup: true });
    shared.dictionaryLoaded = false;
    await loadDictionary(true);
    void refreshLogs();
    setConnectStatus(`Connected: ${currentApiLabel()}`, "ok");
    line(`Connected IDEL terminal to ${currentApiLabel()}`, "ok");
    closeConnectDialog();
  } catch (err) {
    shared.apiBaseUrl = previous;
    shared.remoteApiAuthToken = previousToken;
    if (shared.apiBaseUrl) storageSet(API_BASE_KEY, shared.apiBaseUrl);
    else storageRemove(API_BASE_KEY);
    // The page showed the failed server as offline; the one before is back.
    await refreshServerHealth().catch(() => undefined);
    setConnectStatus(`Connection failed: ${err?.message ?? String(err)}`, "err");
  }
}

async function testConnectDialog() {
  const base = normalizeApiBase(connectUrl?.value ?? "");
  if (base === null) {
    setConnectStatus("Invalid server URL.", "err");
    return;
  }
  const previous = shared.apiBaseUrl;
  const previousToken = shared.remoteApiAuthToken;
  shared.apiBaseUrl = base;
  shared.remoteApiAuthToken = base ? String(connectToken?.value ?? "").trim() : "";
  try {
    const data = await fetchHealth();
    setConnectStatus(`OK: idel ${data.version ?? "unknown"} · ${data.platform ?? "unknown"}`, "ok");
  } catch (err) {
    setConnectStatus(`Failed: ${err?.message ?? String(err)}`, "err");
  } finally {
    shared.apiBaseUrl = previous;
    shared.remoteApiAuthToken = previousToken;
  }
}

async function resetConnectDialog() {
  shared.apiBaseUrl = "";
  shared.remoteApiAuthToken = "";
  storageRemove(API_BASE_KEY);
  if (connectUrl) connectUrl.value = location.origin;
  await refreshServerHealth({ suppressSetup: true }).catch(() => undefined);
  void refreshLogs();
  setConnectStatus("Using local IDEL server.", "ok");
}

function updateConnectUrlFromPorts() {
  const port = portValue(connectLocalPort?.value, 8787);
  if (connectUrl && !connectUrl.value.trim()) connectUrl.value = `http://127.0.0.1:${port}`;
  updateConnectSshCommand();
}

function updateConnectSshCommand() {
  if (!connectSshCommand) return;
  const host = String(connectHost?.value ?? "").trim() || "host";
  const user = String(connectUser?.value ?? "").trim();
  const localPort = portValue(connectLocalPort?.value, 8787);
  const remotePort = portValue(connectRemotePort?.value, 7878);
  const value = `ssh -L ${localPort}:127.0.0.1:${remotePort} ${user ? `${user}@` : ""}${host}`;
  connectSshCommand.value = value;
  connectSshCommand.textContent = value;
}

async function copyConnectSsh() {
  const value = String(connectSshCommand?.value || connectSshCommand?.textContent || "");
  if (!value) return;
  if (clipboardCopyBlocked()) {
    setConnectStatus("Copy is blocked by Preferences.", "");
    return;
  }
  try {
    await writeClipboardText(value);
    setConnectStatus("SSH command copied.", "ok");
  } catch {
    setConnectStatus(value, "");
  }
}

function setConnectStatus(text, kind) {
  if (!connectStatus) return;
  connectStatus.textContent = text;
  connectStatus.className = `connect-status ${kind || ""}`.trim();
}

function portValue(raw, fallback) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
}
