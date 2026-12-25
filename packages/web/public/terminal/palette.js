// The command palette (Ctrl+K).

import { openClaudeSetupDialog } from "./ai-setup.js";
import { dictionaryHaystack, dictionaryInsertLine, loadDictionary, openDictionary } from "./dictionary.js";
import { $, input, workflowCommand, workflowName } from "./dom.js";
import { focusActiveInput, resizeCommandInput, setMultilineBatch } from "./input.js";
import { openKnowledgeBase } from "./knowledge.js";
import { openNativeSessionsDialog } from "./native-sessions.js";
import {
  copyNativeTerminal,
  createNativeTerminalTab,
  restartNativeTerminal,
  sendNativeSignal,
} from "./native-terminal.js";
import { openPreferences } from "./preferences.js";
import { openScreenshotDialog } from "./screenshot.js";
import { openAdvancedSearch } from "./search.js";
import { openSetupChecklist } from "./setup.js";
import { shared } from "./state.js";
import { activeTab, activeTerminalTab, closeTab, createTerminalTab, switchTab } from "./tabs.js";
import { openWorkflowDialog, readWorkflows, runSavedWorkflow } from "./workflows.js";

const paletteDialog = $("palette-dialog");
const paletteOpen = $("palette-open");
const paletteClose = $("palette-close");
const paletteSearch = $("palette-search");
const paletteResults = $("palette-results");
const paletteEmpty = $("palette-empty");
let paletteItems = [];
let paletteSel = 0;

export function initCommandPalette() {
  paletteOpen?.addEventListener("click", () => void openCommandPalette());
  paletteClose?.addEventListener("click", closeCommandPalette);
  paletteDialog?.addEventListener("click", (e) => {
    if (e.target === paletteDialog) closeCommandPalette();
  });
  paletteSearch?.addEventListener("input", renderCommandPalette);
  paletteSearch?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeCommandPalette();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const count = paletteItems.length;
      if (!count) return;
      paletteSel =
        e.key === "ArrowDown"
          ? (paletteSel + 1) % count
          : (paletteSel - 1 + count) % count;
      syncPaletteSelection();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const item = paletteItems[paletteSel] ?? paletteItems[0];
      if (item) runPaletteItem(item);
    }
  });
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && key === "k") {
      e.preventDefault();
      void openCommandPalette();
    }
  });
}

async function openCommandPalette() {
  if (!paletteDialog) return;
  if (typeof paletteDialog.showModal === "function") paletteDialog.showModal();
  else paletteDialog.setAttribute("open", "");
  paletteSearch.value = "";
  renderCommandPalette();
  paletteSearch?.focus();
  await loadDictionary();
  renderCommandPalette();
}

export function closeCommandPalette() {
  if (!paletteDialog) return;
  if (typeof paletteDialog.close === "function" && paletteDialog.open) paletteDialog.close();
  else paletteDialog.removeAttribute("open");
  focusActiveInput();
}

function buildPaletteItems(query) {
  const active = activeTab();
  const actions = [
    paletteAction("New terminal", "Workspace", "Open a new terminal tab", () => createTerminalTab(true)),
    paletteAction("New native shell", "Workspace", "Open a direct OS shell tab", () => createNativeTerminalTab(true)),
    paletteAction("Search terminal history", "Search", "Prompts, answers, commands, and replies", openAdvancedSearch),
    paletteAction("Open shell sessions", "Workspace", "Attach, focus, or close native shell sessions", () => void openNativeSessionsDialog()),
    paletteAction("Open dictionary", "Reference", "Search IDEL to OS mappings", () => void openDictionary()),
    paletteAction("Open knowledge base", "Reference", "Batch, native, sudo, and package examples", openKnowledgeBase),
    paletteAction("Open workflows", "Workflow", "Create and run saved batches", openWorkflowDialog),
    paletteAction("Open setup checklist", "Setup", "Review local IDEL readiness", () => void openSetupChecklist()),
    paletteAction("Preferences", "Settings", "Theme, palette, font size, audit panel", openPreferences),
    paletteAction("Ask AI setup", "AI", "Configure AI providers", () => openClaudeSetupDialog()),
    paletteAction(shared.multilineBatch ? "Turn batch input off" : "Turn batch input on", "Input", "Switch single-line and multiline command entry", () => setMultilineBatch(!shared.multilineBatch)),
  ];
  if (active?.type === "native") {
    actions.splice(2, 0,
      paletteAction("Copy active shell output", "Workspace", "Copy selected text, or the visible native shell output", () => void copyNativeTerminal(active, null)),
      paletteAction("Screenshot active shell", "Workspace", "Open screenshot options for this native shell", () => openScreenshotDialog(active.pane)),
      paletteAction("Interrupt active shell", "Workspace", "Send Ctrl+C / SIGINT to the native shell", () => void sendNativeSignal(active, "interrupt", null)),
      paletteAction("Terminate active shell", "Workspace", "Send SIGTERM to the native shell", () => void sendNativeSignal(active, "terminate", null)),
      paletteAction("Kill active shell", "Workspace", "Send SIGKILL to the native shell", () => {
        if (confirm("Force kill this native shell session?")) void sendNativeSignal(active, "kill", null);
      }),
      paletteAction("Restart active shell", "Workspace", "Stop this shell and start a fresh one in the same tab", () => void restartNativeTerminal(active)),
      paletteAction("Close active shell", "Workspace", "Close this native shell tab", () => closeTab(active)),
    );
  }
  if (input.value.trim()) {
    actions.unshift(paletteAction("Save current input as workflow", "Workflow", input.value.trim(), () => {
      workflowName.value = "";
      workflowCommand.value = input.value.trim();
      openWorkflowDialog();
      workflowName?.focus();
    }));
  }

  const commands = shared.dictionaryEntries.map((entry) => ({
    kind: "Command",
    title: entry.id,
    detail: entry.summary ?? "",
    keywords: [entry.id, entry.category, entry.risk, ...(entry.examples ?? []), dictionaryHaystack(entry)].join(" "),
    run: () => {
      switchTab(activeTerminalTab().id);
      input.value = dictionaryInsertLine(entry);
      resizeCommandInput();
      closeCommandPalette();
      input.focus();
    },
  }));

  const workflows = readWorkflows().map((workflow) => ({
    kind: "Workflow",
    title: workflow.name,
    detail: workflow.command,
    keywords: `${workflow.name} ${workflow.command}`,
    run: () => void runSavedWorkflow(workflow),
  }));

  return [...actions, ...workflows, ...commands]
    .map((item) => ({ item, score: scorePaletteItem(item, query) }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .slice(0, 60)
    .map(({ item }) => item);
}

function paletteAction(title, kind, detail, run) {
  return { title, kind, detail, keywords: `${title} ${kind} ${detail}`, run };
}

function scorePaletteItem(item, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return item.kind === "Action" ? 10 : 1;
  const haystack = `${item.title} ${item.kind} ${item.detail} ${item.keywords ?? ""}`.toLowerCase();
  if (item.title.toLowerCase() === q) return 1000;
  if (item.title.toLowerCase().startsWith(q)) return 800;
  if (haystack.includes(q)) return 400;
  const tokens = q.split(/\s+/).filter(Boolean);
  let score = 0;
  for (const token of tokens) {
    if (!haystack.includes(token)) return -1;
    score += item.title.toLowerCase().includes(token) ? 80 : 30;
  }
  return score;
}

export function renderCommandPalette() {
  if (!paletteResults || !paletteEmpty) return;
  paletteItems = buildPaletteItems(paletteSearch?.value ?? "");
  paletteSel = Math.min(paletteSel, Math.max(0, paletteItems.length - 1));
  paletteResults.innerHTML = "";
  for (const [index, item] of paletteItems.entries()) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "palette-item";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(index === paletteSel));
    const title = document.createElement("div");
    title.className = "palette-item-title";
    const name = document.createElement("span");
    name.textContent = item.title;
    const kind = document.createElement("span");
    kind.className = "palette-kind";
    kind.textContent = item.kind;
    title.append(name, kind);
    const detail = document.createElement("div");
    detail.className = "palette-item-detail";
    detail.textContent = item.detail;
    btn.append(title, detail);
    btn.addEventListener("mouseenter", () => {
      paletteSel = index;
      syncPaletteSelection();
    });
    btn.addEventListener("click", () => runPaletteItem(item));
    paletteResults.appendChild(btn);
  }
  paletteEmpty.hidden = paletteItems.length > 0;
  syncPaletteSelection();
}

function syncPaletteSelection() {
  const items = Array.from(paletteResults?.children ?? []);
  for (const [index, item] of items.entries()) {
    item.classList.toggle("sel", index === paletteSel);
    item.setAttribute("aria-selected", String(index === paletteSel));
  }
  items[paletteSel]?.scrollIntoView?.({ block: "nearest" });
}

function runPaletteItem(item) {
  closeCommandPalette();
  item.run();
}
