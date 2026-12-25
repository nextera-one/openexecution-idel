// Workspace tabs: IDEL terminals, native shells, and file editors.

import { hideCompletions } from "./completion.js";
import { $, completionsEl, form } from "./dom.js";
import { focusActiveInput, syncCommandArea } from "./input.js";
import {
  fitNativeTerminal,
  nativeStatusLabel,
  nativeTabState,
  shutdownNativeSession,
} from "./native-terminal.js";
import { lineNode } from "./output.js";
import { ask } from "./question.js";
import { shared } from "./state.js";

const initialOutput = $("output");
const tabsEl = $("tabs");
let terminalCount = 0;
let activeTabId = "";
let lastTerminalTabId = "";
export const tabs = [];

export function initWorkspace() {
  const terminal = {
    id: `tab-${shared.nextTabId++}`,
    type: "terminal",
    title: "Terminal 1",
    pane: initialOutput,
    history: [],
    histIdx: -1,
  };
  initialOutput.id = `${terminal.id}-panel`;
  initialOutput.setAttribute("aria-labelledby", terminal.id);
  terminalCount = 1;
  tabs.push(terminal);
  activeTabId = terminal.id;
  lastTerminalTabId = terminal.id;
  renderTabs();
}

export function activeTab() {
  return tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
}

export function activeTerminalTab() {
  const tab = activeTab();
  if (tab?.type === "terminal") return tab;
  return tabs.find((candidate) => candidate.id === lastTerminalTabId && candidate.type === "terminal")
    ?? tabs.find((candidate) => candidate.type === "terminal")
    ?? createTerminalTab(false);
}

export function activeOutput() {
  const tab = activeTab();
  if (tab?.type === "terminal" || tab?.type === "native") return tab.pane;
  return activeTerminalTab().pane;
}

export function activeInputHistoryTab() {
  const tab = activeTab();
  if (tab?.type === "terminal" || tab?.type === "native") return tab;
  return activeTerminalTab();
}

export function createTerminalTab(activate = true) {
  terminalCount += 1;
  const pane = document.createElement("section");
  pane.className = "term-output";
  pane.setAttribute("role", "log");
  pane.hidden = true;
  pane.appendChild(lineNode(`Terminal ${terminalCount}. Type an IDEL command and press Enter.`, "muted"));
  form.parentNode.insertBefore(pane, form);
  const tab = {
    id: `tab-${shared.nextTabId++}`,
    type: "terminal",
    title: `Terminal ${terminalCount}`,
    pane,
    history: [],
    histIdx: -1,
  };
  pane.id = `${tab.id}-panel`;
  pane.setAttribute("aria-labelledby", tab.id);
  tabs.push(tab);
  if (activate) switchTab(tab.id);
  else renderTabs();
  return tab;
}

export function tabForOutput(output) {
  return tabs.find((tab) => tab.pane === output) ?? null;
}

export function switchTab(id) {
  const tab = tabs.find((candidate) => candidate.id === id);
  if (!tab) return;
  activeTabId = tab.id;
  if (tab.type === "terminal") lastTerminalTabId = tab.id;
  for (const candidate of tabs) candidate.pane.hidden = candidate.id !== tab.id;
  syncCommandArea();
  completionsEl.hidden = true;
  if (tab.type === "editor") hideCompletions();
  renderTabs();
  fitNativeTerminal(tab);
  focusActiveInput();
}

export async function closeTab(tab) {
  if (!tab) return;
  if (tab.type === "terminal" && tabs.filter((candidate) => candidate.type === "terminal").length === 1) {
    return;
  }
  if (tab.type === "editor" && tab.dirty) {
    const agreed = await ask({
      title: `Close ${tab.title} without saving?`,
      text: "What changed since the last save is lost.",
      yes: "Close without saving",
    });
    if (agreed === null) return;
  }
  if (tab.type === "native") void shutdownNativeSession(tab, { requestServer: true, dispose: true });
  const index = tabs.findIndex((candidate) => candidate.id === tab.id);
  if (index === -1) return;
  const closingActiveEditor = activeTabId === tab.id && tab.type === "editor";
  tabs.splice(index, 1);
  tab.pane.remove();
  if (lastTerminalTabId === tab.id) {
    lastTerminalTabId = tabs.find((candidate) => candidate.type === "terminal")?.id ?? "";
  }
  if (activeTabId === tab.id) {
    const terminal = closingActiveEditor
      ? tabs.find((candidate) => candidate.id === lastTerminalTabId && candidate.type === "terminal")
        ?? tabs.find((candidate) => candidate.type === "terminal")
      : undefined;
    const next = terminal ?? tabs[index] ?? tabs[index - 1] ?? tabs.find((candidate) => candidate.type === "terminal");
    if (next) switchTab(next.id);
  } else {
    renderTabs();
  }
}

export function renderTabs() {
  for (const node of Array.from(tabsEl.querySelectorAll(".workspace-tab"))) node.remove();
  for (const tab of tabs) {
    const btn = document.createElement("div");
    btn.id = tab.id;
    btn.className = "workspace-tab";
    btn.classList.toggle("active", tab.id === activeTabId);
    btn.classList.toggle("dirty", Boolean(tab.dirty));
    btn.classList.toggle("native-tab", tab.type === "native");
    if (tab.type === "native") btn.classList.add(`state-${nativeTabState(tab)}`);
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(tab.id === activeTabId));
    btn.setAttribute("aria-controls", `${tab.id}-panel`);
    btn.tabIndex = tab.id === activeTabId ? 0 : -1;
    btn.title = tab.title;
    const label = document.createElement("span");
    label.className = "tab-label";
    label.textContent = tab.title;
    btn.appendChild(label);
    if (tab.type === "native") {
      const state = nativeTabState(tab);
      const status = document.createElement("span");
      status.className = `tab-status ${state}`;
      status.title = nativeStatusLabel(state);
      btn.appendChild(status);
    }
    const canClose =
      tab.type === "editor" ||
      tab.type === "native" ||
      tabs.filter((candidate) => candidate.type === "terminal").length > 1;
    if (canClose) {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "tab-close";
      close.textContent = "x";
      close.setAttribute("aria-label", `Close ${tab.title}`);
      close.addEventListener("click", (e) => {
        e.stopPropagation();
        void closeTab(tab);
      });
      btn.appendChild(close);
    }
    btn.addEventListener("click", () => switchTab(tab.id));
    btn.addEventListener("keydown", (event) => handleWorkspaceTabKey(event, tab));
    tabsEl.appendChild(btn);
  }
}

function handleWorkspaceTabKey(event, tab) {
  if (event.target !== event.currentTarget) return;
  const index = tabs.findIndex((candidate) => candidate.id === tab.id);
  let target;
  if (event.key === "ArrowRight") target = tabs[(index + 1) % tabs.length];
  else if (event.key === "ArrowLeft") target = tabs[(index - 1 + tabs.length) % tabs.length];
  else if (event.key === "Home") target = tabs[0];
  else if (event.key === "End") target = tabs[tabs.length - 1];
  else if (event.key === "Enter" || event.key === " ") target = tab;
  else if (event.key === "Delete") {
    event.preventDefault();
    void closeTab(tab);
    return;
  } else return;
  event.preventDefault();
  if (target) {
    switchTab(target.id);
    document.getElementById(target.id)?.focus();
  }
}
