// The list of native shell sessions on the server.

import { apiFetch } from "./api.js";
import { $, nativeSessionsOpen } from "./dom.js";
import { focusActiveInput } from "./input.js";
import {
  attachNativeSession,
  nativeNotice,
  restartNativeTerminal,
  updateNativeShellUi,
} from "./native-terminal.js";
import { line } from "./output.js";
import { ask } from "./question.js";
import { shared } from "./state.js";
import { switchTab, tabs } from "./tabs.js";
import { workflowButton } from "./workflows.js";

const nativeSessionsDialog = $("native-sessions-dialog");
const nativeSessionsClose = $("native-sessions-close");
const nativeSessionsRefresh = $("native-sessions-refresh");
const nativeSessionsCloseAll = $("native-sessions-close-all");
const nativeSessionsList = $("native-sessions-list");
const nativeSessionsEmpty = $("native-sessions-empty");
let nativeSessionRefreshTimer = 0;

export function initNativeSessionsDialog() {
  nativeSessionsOpen?.addEventListener("click", () => void openNativeSessionsDialog());
  nativeSessionsClose?.addEventListener("click", closeNativeSessionsDialog);
  nativeSessionsDialog?.addEventListener("click", (e) => {
    if (e.target === nativeSessionsDialog) closeNativeSessionsDialog();
  });
  nativeSessionsRefresh?.addEventListener("click", () => void refreshNativeSessionsDialog());
  nativeSessionsCloseAll?.addEventListener("click", () => void closeAllNativeSessions());
}

export async function openNativeSessionsDialog() {
  if (!nativeSessionsDialog) return;
  if (!shared.nativeAvailable) {
    line("Native shell sessions are disabled on this server.", "err");
    return;
  }
  renderNativeSessionsLoading();
  if (typeof nativeSessionsDialog.showModal === "function") nativeSessionsDialog.showModal();
  else nativeSessionsDialog.setAttribute("open", "");
  await refreshNativeSessionsDialog();
}

function closeNativeSessionsDialog() {
  if (!nativeSessionsDialog) return;
  if (typeof nativeSessionsDialog.close === "function" && nativeSessionsDialog.open) nativeSessionsDialog.close();
  else nativeSessionsDialog.removeAttribute("open");
  focusActiveInput();
}

function renderNativeSessionsLoading() {
  if (!nativeSessionsList || !nativeSessionsEmpty) return;
  nativeSessionsList.innerHTML = "";
  nativeSessionsEmpty.hidden = false;
  nativeSessionsEmpty.textContent = "Loading shell sessions...";
  if (nativeSessionsCloseAll) nativeSessionsCloseAll.disabled = true;
}

async function refreshNativeSessionsDialog() {
  if (!nativeSessionsList || !nativeSessionsEmpty) return [];
  try {
    const sessions = await fetchNativeSessions();
    renderNativeSessions(sessions);
    return sessions;
  } catch (err) {
    nativeSessionsList.innerHTML = "";
    nativeSessionsEmpty.hidden = false;
    nativeSessionsEmpty.textContent = "Could not load shell sessions.";
    line("Shell sessions refresh failed: " + (err?.message ?? String(err)), "err");
    return [];
  }
}

async function fetchNativeSessions() {
  const res = await apiFetch("/api/native/sessions");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const sessions = await res.json();
  return Array.isArray(sessions) ? sessions : [];
}

function renderNativeSessions(sessions) {
  if (!nativeSessionsList || !nativeSessionsEmpty) return;
  const sorted = [...sessions].sort((a, b) => String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? "")));
  nativeSessionsList.innerHTML = "";
  for (const info of sorted) nativeSessionsList.appendChild(nativeSessionItem(info));
  nativeSessionsEmpty.hidden = sorted.length > 0;
  nativeSessionsEmpty.textContent = "No running native shell sessions.";
  if (nativeSessionsCloseAll) nativeSessionsCloseAll.disabled = sorted.length === 0;
}

function nativeSessionItem(info) {
  const localTab = nativeTabForSession(info.id);
  const item = document.createElement("article");
  item.className = "native-session-item";

  const title = document.createElement("div");
  title.className = "native-session-title";
  const name = document.createElement("span");
  const code = document.createElement("code");
  code.textContent = String(info.shell ?? "shell");
  name.appendChild(code);
  const state = document.createElement("span");
  state.className = localTab ? "native-session-local" : "palette-kind";
  state.textContent = localTab ? "open tab" : "server";
  title.append(name, state);

  const detail = document.createElement("div");
  detail.className = "native-session-detail";
  detail.textContent = nativeSessionDetail(info);

  const actions = document.createElement("div");
  actions.className = "native-session-actions";
  actions.append(
    workflowButton(localTab ? "Focus" : "Attach", () => {
      if (localTab) switchTab(localTab.id);
      else attachNativeSession(info);
      closeNativeSessionsDialog();
    }),
  );
  if (localTab) {
    actions.append(workflowButton("Restart", () => {
      closeNativeSessionsDialog();
      void restartNativeTerminal(localTab);
    }));
  }
  actions.append(workflowButton("Close", () => void closeNativeSessionId(info.id)));

  item.append(title, detail, actions);
  return item;
}

function nativeSessionDetail(info) {
  const bits = [
    String(info.cwd ?? ""),
    info.pid ? `pid ${info.pid}` : "",
    `${Number(info.cols ?? 0) || 80}x${Number(info.rows ?? 0) || 24}`,
    info.startedAt ? `started ${formatNativeSessionTime(info.startedAt)}` : "",
  ].filter(Boolean);
  return bits.join(" · ");
}

function formatNativeSessionTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function nativeTabForSession(id) {
  if (!id) return null;
  return tabs.find((tab) => tab.type === "native" && tab.native?.id === id) ?? null;
}

export function scheduleNativeSessionsRefresh(delay = 250) {
  if (nativeSessionRefreshTimer) clearTimeout(nativeSessionRefreshTimer);
  nativeSessionRefreshTimer = window.setTimeout(() => {
    nativeSessionRefreshTimer = 0;
    if (nativeSessionsDialog?.open) void refreshNativeSessionsDialog();
  }, delay);
}

async function closeNativeSessionId(id) {
  const sessionId = String(id ?? "");
  if (!sessionId) return false;
  const localTab = nativeTabForSession(sessionId);
  if (localTab) {
    localTab.native.stopping = true;
    updateNativeShellUi(localTab);
  }
  try {
    const res = await apiFetch(`/api/native/${encodeURIComponent(sessionId)}/close`, { method: "POST" });
    if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    if (localTab) {
      if (res.status === 404) {
        localTab.native.closed = true;
        localTab.native.stopping = false;
        localTab.native.exitCode = null;
        nativeNotice(localTab, "Shell session is no longer running.");
        updateNativeShellUi(localTab);
      } else {
        nativeNotice(localTab, "Close signal sent.");
      }
    }
    scheduleNativeSessionsRefresh();
    return true;
  } catch (err) {
    if (localTab) {
      localTab.native.stopping = false;
      updateNativeShellUi(localTab);
    }
    line("Close shell failed: " + (err?.message ?? String(err)), "err");
    return false;
  }
}

async function closeAllNativeSessions() {
  const sessions = await fetchNativeSessions().catch((err) => {
    line("Close all shells failed: " + (err?.message ?? String(err)), "err");
    return [];
  });
  if (!sessions.length) {
    renderNativeSessions([]);
    return;
  }
  const agreed = await ask({
    title: `Close ${sessions.length} native shell session(s)?`,
    text: "The programs that run in them end.",
    yes: "Close all",
  });
  if (agreed === null) return;
  await Promise.all(sessions.map((session) => closeNativeSessionId(session.id)));
  await refreshNativeSessionsDialog();
}
