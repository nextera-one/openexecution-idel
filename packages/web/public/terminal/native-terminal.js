// Native shell tabs, drawn by xterm.js.

import { appendNativeOutput, defaultAnsiState } from "./ansi.js";
import { apiFetch } from "./api.js";
import {
  clipboardCopyBlocked,
  flashButton,
  queueNativePaste,
  showClipboardBlocked,
  writeClipboardText,
} from "./clipboard.js";
import { form } from "./dom.js";
import { focusActiveInput, syncCommandArea } from "./input.js";
import {
  nativeTabForSession,
  openNativeSessionsDialog,
  scheduleNativeSessionsRefresh,
} from "./native-sessions.js";
import { line, paneLine } from "./output.js";
import { ask } from "./question.js";
import { openScreenshotDialog } from "./screenshot.js";
import { openShellScreen } from "./shell-screen.js";
import { shared } from "./state.js";
import { activeTab, closeTab, renderTabs, switchTab, tabs } from "./tabs.js";

let nativeTerminalCount = 0;
let nextNativeGeneration = 1;

export function createNativeTerminalTab(activate = true, options = {}) {
  if (!options.session && !shared.nativeAvailable) {
    line("Native shell tabs are disabled on this server.", "err");
    return null;
  }
  nativeTerminalCount += 1;
  const nativeNumber = nativeTerminalCount;
  const pane = document.createElement("section");
  pane.className = "term-output native-output";
  pane.setAttribute("role", "region");
  pane.hidden = true;
  form.parentNode.insertBefore(pane, form);
  const tab = {
    id: `tab-${shared.nextTabId++}`,
    type: "native",
    title: `Shell ${nativeNumber}`,
    pane,
    history: [],
    histIdx: -1,
    native: createNativeState(nativeNumber),
  };
  pane.id = `${tab.id}-panel`;
  pane.setAttribute("aria-labelledby", tab.id);
  buildNativeToolbar(tab);
  tabs.push(tab);
  if (activate) switchTab(tab.id);
  else renderTabs();
  mountNativeTerminal(tab);
  if (options.session) {
    attachNativeSessionToTab(tab, options.session);
  } else {
    nativeNotice(tab, "Starting native shell...");
    nativeNotice(tab, "Direct OS shell: not parsed by IDEL and not written to OpenLogs.");
    void startNativeTerminal(tab);
  }
  focusActiveInput();
  return tab;
}

function createNativeState(number) {
  return {
    number,
    generation: nextNativeGeneration++,
    id: "",
    shell: "",
    cwd: "",
    pid: undefined,
    startedAt: "",
    pty: true,
    eventSource: null,
    inputBuffer: "",
    flushTimer: 0,
    writeChain: Promise.resolve(),
    terminal: null,
    resizeTimer: 0,
    cols: 80,
    rows: 24,
    sentCols: 0,
    sentRows: 0,
    streamBody: null,
    ansi: defaultAnsiState(),
    closed: false,
    stopping: false,
    streamDisconnected: false,
    exitCode: null,
    toolbar: null,
    toolbarTitle: null,
    toolbarMeta: null,
    toolbarStatus: null,
    restartButton: null,
    closeButton: null,
    signalButtons: [],
  };
}

function buildNativeToolbar(tab) {
  if (tab.type !== "native") return null;
  const toolbar = document.createElement("div");
  toolbar.className = "native-toolbar";
  const title = document.createElement("span");
  title.className = "native-toolbar-title";
  const meta = document.createElement("span");
  meta.className = "native-toolbar-meta";
  const spacer = document.createElement("span");
  spacer.className = "native-toolbar-spacer";
  const status = document.createElement("span");
  status.className = "native-status-pill";
  const copy = nativeToolbarButton("Copy", () => void copyNativeTerminal(tab, copy));
  copy.title = "Copy selected native terminal text, or visible output";
  const shot = nativeToolbarButton("Shot", () => openScreenshotDialog(tab.pane));
  shot.title = "Screenshot this native shell";
  const interrupt = nativeToolbarButton("Ctrl+C", () => void sendNativeSignal(tab, "interrupt", interrupt));
  interrupt.title = "Send SIGINT / Ctrl+C";
  const terminate = nativeToolbarButton("Term", () => void sendNativeSignal(tab, "terminate", terminate));
  terminate.title = "Send SIGTERM";
  const kill = nativeToolbarButton("Kill", () => void killNativeShell(tab, kill));
  kill.title = "Send SIGKILL";
  const sessions = nativeToolbarButton("Sessions", () => void openNativeSessionsDialog());
  const restart = nativeToolbarButton("Restart", () => void restartNativeTerminal(tab));
  const close = nativeToolbarButton("Close", () => void closeTab(tab));
  toolbar.append(title, meta, spacer, status, copy, shot, interrupt, terminate, kill, sessions, restart, close);
  tab.native.toolbar = toolbar;
  tab.native.toolbarTitle = title;
  tab.native.toolbarMeta = meta;
  tab.native.toolbarStatus = status;
  tab.native.restartButton = restart;
  tab.native.closeButton = close;
  tab.native.signalButtons = [interrupt, terminate, kill];
  tab.pane.appendChild(toolbar);
  updateNativeShellUi(tab, { renderTabs: false });
  return toolbar;
}

function nativeToolbarButton(label, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "editor-btn";
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  return btn;
}

export function updateNativeShellUi(tab, options = {}) {
  if (tab?.type !== "native" || !tab.native) return;
  const state = nativeTabState(tab);
  if (tab.native.toolbarTitle) tab.native.toolbarTitle.textContent = tab.native.shell || tab.title;
  if (tab.native.toolbarMeta) tab.native.toolbarMeta.textContent = nativeTabMeta(tab);
  if (tab.native.toolbarStatus) {
    tab.native.toolbarStatus.className = `native-status-pill ${state}`;
    tab.native.toolbarStatus.textContent = nativeStatusLabel(state);
  }
  if (tab.native.restartButton) tab.native.restartButton.disabled = tab.native.stopping && !tab.native.closed;
  if (tab.native.closeButton) tab.native.closeButton.disabled = state === "exited" && !tab.native.id;
  for (const btn of tab.native.signalButtons ?? []) btn.disabled = !tab.native.id || tab.native.closed;
  if (options.renderTabs !== false) renderTabs();
}

export function nativeTabState(tab) {
  if (tab?.type !== "native" || !tab.native) return "exited";
  if (tab.native.stopping) return "stopping";
  if (tab.native.closed) return "exited";
  if (!tab.native.id) return "starting";
  if (tab.native.streamDisconnected) return "disconnected";
  return "running";
}

export function nativeStatusLabel(state) {
  switch (state) {
    case "running":
      return "running";
    case "starting":
      return "starting";
    case "stopping":
      return "stopping";
    case "disconnected":
      return "offline";
    default:
      return "exited";
  }
}

function nativeTabMeta(tab) {
  const native = tab?.native;
  if (!native) return "";
  const size = `${native.cols || 80}x${native.rows || 24}`;
  const pid = native.pid ? `pid ${native.pid}` : "";
  return [native.cwd, pid, size].filter(Boolean).join(" · ");
}

export async function copyNativeTerminal(tab, button) {
  if (clipboardCopyBlocked()) {
    flashButton(button, "Blocked");
    showClipboardBlocked("Copy");
    return;
  }
  const text = nativeTerminalCopyText(tab);
  if (!text.trim()) {
    flashButton(button, "Empty");
    return;
  }
  try {
    await writeClipboardText(text);
    flashButton(button, "Copied");
  } catch {
    flashButton(button, "Failed");
  }
}

function nativeTerminalCopyText(tab) {
  const selected = tab?.native?.terminal?.selection() ?? "";
  if (selected.trim()) return selected;
  return nativeTerminalBufferText(tab, "visible");
}

export async function sendNativeSignal(tab, signal, button) {
  if (!tab?.native?.id || tab.native.closed || tab.native.stopping) {
    flashButton(button, "Off");
    return false;
  }
  if (signal === "kill") {
    tab.native.stopping = true;
    updateNativeShellUi(tab);
  }
  try {
    const res = await apiFetch(`/api/native/${encodeURIComponent(tab.native.id)}/signal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signal }),
    });
    if (!res.ok) {
      if (signal === "kill") {
        tab.native.stopping = false;
        updateNativeShellUi(tab);
      }
      if (res.status === 404) {
        tab.native.closed = true;
        updateNativeShellUi(tab);
      }
      flashButton(button, "Failed");
      return false;
    }
    flashButton(button, "Sent");
    if (signal !== "interrupt") scheduleNativeSessionsRefresh();
    return true;
  } catch {
    if (signal === "kill") {
      tab.native.stopping = false;
      updateNativeShellUi(tab);
    }
    flashButton(button, "Failed");
    return false;
  }
}

export function nativeTerminalBufferText(tab, scope = "visible") {
  return tab?.native?.terminal ? tab.native.terminal.text(scope) : textFromNativeFallback(tab?.pane);
}

function textFromNativeFallback(output) {
  return Array.from(output?.querySelectorAll?.(".line-body") ?? [])
    .map((node) => node.textContent.trimEnd())
    .filter(Boolean)
    .join("\n");
}

function mountNativeTerminal(tab) {
  const { Terminal, FitAddon } = globalThis;
  if (!Terminal || !FitAddon || tab.native.terminal) return;

  const host = document.createElement("div");
  host.className = "native-xterm";
  tab.pane.appendChild(host);
  tab.native.terminal = openShellScreen(host, {
    Terminal,
    FitAddon: FitAddon.FitAddon,
    onPaste: (text) => queueNativePaste(tab, text),
    onData: (data) => queueNativeInput(tab, data, true),
    onResize: (cols, rows) => queueNativeResize(tab, cols, rows),
  });
  if (activeTab()?.id === tab.id) syncCommandArea();
}

export function nativeNotice(tab, text) {
  if (tab.native?.terminal) {
    tab.native.terminal.notice(text);
    return;
  }
  paneLine(tab, text, "muted");
}

export function fitNativeTerminal(tab) {
  tab?.native?.terminal?.fit();
}

export function updateNativeTerminalAppearance() {
  for (const tab of tabs) tab.native?.terminal?.restyle();
}

async function startNativeTerminal(tab) {
  if (!shared.nativeAvailable) {
    nativeNotice(tab, "Native terminals are disabled on this server.");
    tab.native.closed = true;
    updateNativeShellUi(tab);
    return;
  }
  const generation = tab.native.generation;
  try {
    const size = nativeTerminalSize(tab);
    const res = await apiFetch("/api/native/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(size),
    });
    const body = await res.json().catch(() => ({}));
    if (tab.native.generation !== generation) return;
    if (!res.ok) {
      nativeNotice(tab, "Native terminal error: " + (body.error ?? `HTTP ${res.status}`));
      tab.native.closed = true;
      updateNativeShellUi(tab);
      return;
    }
    applyNativeSessionInfo(tab, body, size);
    nativeNotice(tab, `${body.shell ?? "shell"} · ${body.cwd ?? ""}`);
    updateNativeShellUi(tab);
    queueNativeResize(tab, tab.native.cols || size.cols, tab.native.rows || size.rows, true);
    openNativeStream(tab);
    scheduleNativeSessionsRefresh();
  } catch (err) {
    if (tab.native.generation !== generation) return;
    nativeNotice(tab, "Native terminal error: " + (err?.message ?? String(err)));
    tab.native.closed = true;
    updateNativeShellUi(tab);
  }
}

function applyNativeSessionInfo(tab, info, fallbackSize = {}) {
  if (tab?.type !== "native" || !tab.native) return;
  tab.native.id = String(info.id ?? tab.native.id ?? "");
  tab.native.shell = String(info.shell ?? tab.native.shell ?? "");
  tab.native.cwd = String(info.cwd ?? tab.native.cwd ?? "");
  tab.native.pid = info.pid;
  tab.native.startedAt = String(info.startedAt ?? tab.native.startedAt ?? "");
  tab.native.pty = info.pty !== false;
  tab.native.cols = Number(info.cols ?? fallbackSize.cols ?? tab.native.cols) || tab.native.cols || 80;
  tab.native.rows = Number(info.rows ?? fallbackSize.rows ?? tab.native.rows) || tab.native.rows || 24;
  tab.native.sentCols = Number(info.cols ?? fallbackSize.cols ?? tab.native.sentCols) || tab.native.sentCols || 0;
  tab.native.sentRows = Number(info.rows ?? fallbackSize.rows ?? tab.native.sentRows) || tab.native.sentRows || 0;
  tab.native.closed = Boolean(info.exited);
  tab.native.stopping = false;
  tab.native.streamDisconnected = false;
  tab.native.exitCode = info.exitCode ?? null;
  tab.title = tab.native.pty ? `PTY ${tab.native.number}` : `Shell ${tab.native.number}`;
}

export function attachNativeSession(info) {
  const existing = nativeTabForSession(info?.id);
  if (existing) {
    switchTab(existing.id);
    return existing;
  }
  return createNativeTerminalTab(true, { session: info });
}

function attachNativeSessionToTab(tab, info) {
  const size = nativeTerminalSize(tab);
  applyNativeSessionInfo(tab, info, size);
  nativeNotice(tab, `Attached to ${tab.native.shell || "shell"} · ${tab.native.cwd || ""}`);
  updateNativeShellUi(tab);
  openNativeStream(tab);
  queueNativeResize(tab, tab.native.cols || size.cols, tab.native.rows || size.rows, true);
  scheduleNativeSessionsRefresh();
}

function openNativeStream(tab) {
  if (!tab.native?.id || typeof ReadableStream === "undefined") return;
  const generation = tab.native.generation;
  const controller = new AbortController();
  const source = { close: () => controller.abort() };
  tab.native.eventSource = source;
  void consumeNativeStream(tab, generation, controller, source);
}

async function consumeNativeStream(tab, generation, controller, source) {
  let endedNormally = false;
  let failureDetail = "";
  try {
    const res = await apiFetch(`/api/native/${encodeURIComponent(tab.native.id)}/stream`, {
      headers: { accept: "text/event-stream" },
      signal: controller.signal,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    while (!controller.signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      buffered = buffered.replaceAll("\r\n", "\n");
      let boundary;
      while ((boundary = buffered.indexOf("\n\n")) >= 0) {
        const block = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        if (dispatchNativeSseBlock(tab, generation, block)) {
          endedNormally = true;
          await reader.cancel().catch(() => undefined);
          return;
        }
      }
    }
    endedNormally = tab.native.closed;
  } catch (err) {
    if (controller.signal.aborted) return;
    failureDetail = err?.message ?? String(err);
  } finally {
    const lost = tab.native.generation === generation && !controller.signal.aborted && !endedNormally;
    if (lost) {
      if (!tab.native.closed) {
        paneLine(
          tab,
          `native shell stream disconnected${failureDetail ? `: ${failureDetail}` : ""}`,
          "err",
        );
      }
      tab.native.streamDisconnected = true;
      tab.native.stopping = false;
      updateNativeShellUi(tab);
      scheduleNativeSessionsRefresh();
      if (tab.native.eventSource === source) tab.native.eventSource = null;
    }
  }
}

function dispatchNativeSseBlock(tab, generation, block) {
  if (tab.native.generation !== generation) return true;
  let event = "message";
  const dataLines = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  let data = {};
  try {
    data = JSON.parse(dataLines.join("\n") || "{}");
  } catch {
    data = {};
  }
  if (event === "ready") {
    applyNativeSessionInfo(tab, data, nativeTerminalSize(tab));
    updateNativeShellUi(tab);
  } else if (event === "data") {
    appendNativeOutput(tab, data.data ?? "");
  } else if (event === "exit") {
    tab.native.closed = true;
    tab.native.stopping = false;
    tab.native.exitCode = data.code ?? null;
    paneLine(tab, `native shell exited${data.code == null ? "" : ` (${data.code})`}`, "muted");
    updateNativeShellUi(tab);
    scheduleNativeSessionsRefresh();
    return true;
  } else if (event === "done") {
    return true;
  }
  return false;
}

export function pasteIntoNative(tab, text) {
  if (tab.native.terminal) tab.native.terminal.paste(text);
  else queueNativeInput(tab, text, true);
}

export function queueNativeInput(tab, data, immediate = false) {
  if (!tab?.native?.id || tab.native.closed || tab.native.stopping || tab.native.streamDisconnected) return;
  tab.native.inputBuffer += data;
  if (immediate) {
    void flushNativeInput(tab);
    return;
  }
  if (!tab.native.flushTimer) {
    tab.native.flushTimer = window.setTimeout(() => {
      tab.native.flushTimer = 0;
      void flushNativeInput(tab);
    }, 12);
  }
}

function nativeTerminalSize(tab) {
  const size = tab?.native?.terminal?.size() ?? tab?.native;
  return {
    cols: Math.max(2, Math.min(1000, Math.floor(Number(size?.cols || 80)))),
    rows: Math.max(1, Math.min(1000, Math.floor(Number(size?.rows || 24)))),
  };
}

function queueNativeResize(tab, cols, rows, immediate = false) {
  if (!tab?.native || tab.native.closed || tab.native.stopping) return;
  const size = {
    cols: Math.max(2, Math.min(1000, Math.floor(Number(cols) || 80))),
    rows: Math.max(1, Math.min(1000, Math.floor(Number(rows) || 24))),
  };
  tab.native.cols = size.cols;
  tab.native.rows = size.rows;
  if (!tab.native.id) return;
  if (immediate) {
    void sendNativeResize(tab);
    return;
  }
  if (tab.native.resizeTimer) clearTimeout(tab.native.resizeTimer);
  tab.native.resizeTimer = window.setTimeout(() => {
    tab.native.resizeTimer = 0;
    void sendNativeResize(tab);
  }, 80);
}

async function sendNativeResize(tab) {
  if (!tab?.native?.id || tab.native.closed || tab.native.stopping) return;
  if (tab.native.resizeTimer) {
    clearTimeout(tab.native.resizeTimer);
    tab.native.resizeTimer = 0;
  }
  const { cols, rows } = nativeTerminalSize(tab);
  tab.native.cols = cols;
  tab.native.rows = rows;
  if (tab.native.sentCols === cols && tab.native.sentRows === rows) return;
  try {
    const res = await apiFetch(`/api/native/${encodeURIComponent(tab.native.id)}/resize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cols, rows }),
    });
    if (res.ok) {
      tab.native.sentCols = cols;
      tab.native.sentRows = rows;
      updateNativeShellUi(tab, { renderTabs: false });
    }
  } catch {
    /* resize is best-effort; input/output remains usable */
  }
}

async function flushNativeInput(tab) {
  if (!tab?.native?.id || tab.native.closed || tab.native.stopping || tab.native.streamDisconnected) return;
  if (tab.native.flushTimer) {
    clearTimeout(tab.native.flushTimer);
    tab.native.flushTimer = 0;
  }
  const data = tab.native.inputBuffer;
  if (!data) return;
  tab.native.inputBuffer = "";
  tab.native.writeChain = tab.native.writeChain.then(async () => {
    const res = await apiFetch(`/api/native/${encodeURIComponent(tab.native.id)}/input`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data }),
    });
    if (!res.ok) paneLine(tab, `native input failed: HTTP ${res.status}`, "err");
  }).catch((err) => {
    paneLine(tab, "native input failed: " + (err?.message ?? String(err)), "err");
  });
  await tab.native.writeChain;
}

export async function shutdownNativeSession(tab, options = {}) {
  if (!tab?.native) return false;
  const requestServer = options.requestServer !== false;
  const dispose = options.dispose !== false;
  const sessionId = tab.native.closed ? "" : tab.native.id;
  const generation = tab.native.generation;
  tab.native.stopping = true;
  tab.native.closed = true;
  updateNativeShellUi(tab, { renderTabs: options.renderTabs });
  tab.native.eventSource?.close();
  if (tab.native.flushTimer) clearTimeout(tab.native.flushTimer);
  if (tab.native.resizeTimer) clearTimeout(tab.native.resizeTimer);
  tab.native.flushTimer = 0;
  tab.native.resizeTimer = 0;
  tab.native.inputBuffer = "";
  if (dispose) {
    tab.native.terminal?.dispose();
  }
  if (requestServer && sessionId) {
    await apiFetch(`/api/native/${encodeURIComponent(sessionId)}/close`, { method: "POST" }).catch(() => undefined);
  }
  if (tab.native.generation === generation) {
    tab.native.stopping = false;
    updateNativeShellUi(tab, { renderTabs: options.renderTabs });
  }
  scheduleNativeSessionsRefresh();
  return true;
}

export async function killNativeShell(tab, button) {
  const agreed = await ask({
    title: "Force kill this native shell session?",
    text: "Its programs end at once and cannot save anything.",
    yes: "Force kill",
  });
  if (agreed !== null) await sendNativeSignal(tab, "kill", button);
}

export async function restartNativeTerminal(tab) {
  if (tab?.type !== "native" || !tab.native) return;
  const number = tab.native.number;
  await shutdownNativeSession(tab, { requestServer: true, dispose: true, renderTabs: false });
  tab.pane.innerHTML = "";
  tab.native = createNativeState(number);
  tab.title = `Shell ${number}`;
  buildNativeToolbar(tab);
  mountNativeTerminal(tab);
  nativeNotice(tab, "Restarting native shell...");
  nativeNotice(tab, "Direct OS shell: not parsed by IDEL and not written to OpenLogs.");
  updateNativeShellUi(tab);
  renderTabs();
  syncCommandArea();
  focusActiveInput();
  void startNativeTerminal(tab);
}
