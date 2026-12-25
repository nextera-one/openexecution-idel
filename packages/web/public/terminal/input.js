// The input box: modes, keys, history, and submitting.

import { askClaudeUnavailable, openClaudeSetupDialog } from "./ai-setup.js";
import { runAsk } from "./ask.js";
import { clearTerminalLines } from "./clear.js";
import { clipboardPasteBlocked, queueNativePaste, showClipboardBlocked } from "./clipboard.js";
import {
  askAiIntent,
  idelPromptCommandValue,
  isAskAiCommand,
  isBatchLine,
  isEditorCommand,
  isSingleLocalClearCommand,
  isWorkflowCommand,
  multilineCommands,
  parseLearnCommand,
} from "../text/command-line.js";
import {
  afterAnswer,
  applyCompletion,
  hideCompletions,
  updateCompletions,
  updateCompletionSelection,
  visibleCompletionCount,
} from "./completion.js";
import { $, completionsEl, form, input, modeAskBtn, newNativeTerminalBtn } from "./dom.js";
import { runEditorCommand } from "./editor.js";
import { ctrlCopies } from "../text/platform.js";
import { renderKnowledgeBase } from "./knowledge.js";
import { runLearnCommand } from "./learn.js";
import { createNativeTerminalTab, queueNativeInput } from "./native-terminal.js";
import { line } from "./output.js";
import { scheduleRiskPreview } from "./risk-preview.js";
import { runIdel, runMultilineBatch } from "./run.js";
import { shared } from "./state.js";
import { acceptGhost, expandShorthand, scheduleSuggestions, showNextCommands, suggestWithAi } from "./suggestions.js";
import { activeInputHistoryTab, activeTab, activeTerminalTab, createTerminalTab, switchTab } from "./tabs.js";
import { handleWorkflowCommand } from "./workflows.js";

const welcomeAsk = $("welcome-ask");
const promptEl = $("prompt");
const aiInputProgress = $("ai-input-progress");
const aiInputProgressText = $("ai-input-progress-text");
const batchToggle = $("batch-toggle");
const modeIdelBtn = $("mode-idel");
const newTerminalBtn = $("new-terminal");
const compactInputMedia = typeof window.matchMedia === "function" ? window.matchMedia("(max-width: 520px)") : null;
let aiPromptProgressText = "Asking AI";

export function initWelcomeActions() {
  for (const button of document.querySelectorAll("[data-starter-command]")) {
    button.addEventListener("click", () => {
      setMode("idel", { suppressSetup: true });
      input.value = button.dataset.starterCommand || "";
      resizeCommandInput();
      scheduleRiskPreview();
      input.focus();
    });
  }
  welcomeAsk?.addEventListener("click", () => setMode("ask"));
}

export function focusActiveInput() {
  const tab = activeTab();
  if (tab?.type === "native") {
    tab.native?.terminal?.focus?.();
    return;
  }
  if (tab?.type !== "editor") input.focus();
}

export function syncCommandArea() {
  const tab = activeTab();
  const editorActive = tab?.type === "editor";
  const nativeActive = tab?.type === "native";
  const nativeXtermActive = nativeActive && Boolean(tab?.native?.terminal);
  const hidden = editorActive || nativeXtermActive;
  const showAiProgress = shared.aiPromptBusy && !hidden && !nativeActive;
  form.hidden = hidden;
  form.setAttribute("aria-hidden", String(hidden));
  form.setAttribute("aria-busy", String(showAiProgress));
  form.classList.toggle("ai-working", showAiProgress);
  input.disabled = editorActive || ((shared.commandBusy || shared.aiPromptBusy) && !nativeActive);
  if (aiInputProgress) {
    aiInputProgress.hidden = !showAiProgress;
    aiInputProgress.setAttribute("aria-hidden", String(!showAiProgress));
  }
  if (aiInputProgressText) aiInputProgressText.textContent = aiPromptProgressText;
  batchToggle.hidden = nativeActive;
  batchToggle.setAttribute("aria-hidden", String(nativeActive));
  if (editorActive) {
    input.value = "";
    hideCompletions();
  }
  if (nativeActive) {
    input.value = "";
    hideCompletions();
  }
  syncPrompt();
  syncInputPlaceholder();
  resizeCommandInput();
}

export function setAiPromptProgress(active, text = "Asking AI") {
  shared.aiPromptBusy = active === true;
  aiPromptProgressText = text;
  syncCommandArea();
}

export function updateAiPromptProgress(text) {
  aiPromptProgressText = text || "Asking AI";
  if (shared.aiPromptBusy) syncCommandArea();
}

export function setMode(next, options = {}) {
  if (next === "ask" && askClaudeUnavailable()) {
    if (!options.suppressSetup) openClaudeSetupDialog({ switchToAsk: true });
    next = "idel";
  }
  shared.mode = next;
  modeIdelBtn.classList.toggle("active", shared.mode === "idel");
  modeAskBtn.classList.toggle("active", shared.mode === "ask");
  syncPrompt();
  syncInputPlaceholder();
  hideCompletions();
  syncCommandArea();
  resizeCommandInput();
  focusActiveInput();
}

function syncPrompt() {
  const nativeActive = activeTab()?.type === "native";
  promptEl.textContent = nativeActive ? "sh>" : shared.mode === "ask" ? "?" : "idel>";
  promptEl.classList.toggle("ask", shared.mode === "ask" && !nativeActive);
  promptEl.classList.toggle("native", nativeActive);
}

function syncInputPlaceholder() {
  const compact = compactInputMedia?.matches ?? false;
  if (activeTab()?.type === "native") {
    input.placeholder = compact ? "native shell" : "native shell input is live: Tab, arrows, Ctrl+C go to the shell";
    return;
  }
  if (shared.aiPromptBusy) {
    input.placeholder = compact ? "AI working..." : "AI is working; progress is shown beside the input";
    return;
  }
  input.placeholder =
    shared.mode === "ask"
      ? compact ? "ask, or idel>" : "describe what you want, or type idel> for command autocomplete"
      : shared.multilineBatch
        ? compact ? "batch lines (Ctrl+Enter)" : "one command per line   (Ctrl+Enter to run, Tab completes current line)"
        : compact ? "command (Tab, ↑/↓)" : "verb.scope param=value   (Tab to complete, ↑/↓ history)";
}

export function setMultilineBatch(next) {
  shared.multilineBatch = Boolean(next);
  form.classList.toggle("multiline", shared.multilineBatch);
  batchToggle?.classList.toggle("active", shared.multilineBatch);
  batchToggle?.setAttribute("aria-pressed", String(shared.multilineBatch));
  batchToggle?.setAttribute(
    "title",
    shared.multilineBatch
      ? "Multiline batch input is on. Ctrl+B toggles; Ctrl+Enter runs."
      : "Multiline batch input. Ctrl+B toggles; Ctrl+Enter runs.",
  );
  renderKnowledgeBase();
  syncInputPlaceholder();
  resizeCommandInput();
  focusActiveInput();
}

export function resizeCommandInput() {
  if (!input || input.tagName !== "TEXTAREA") return;
  input.style.height = "auto";
  const max = shared.multilineBatch && activeTab()?.type !== "native" ? 144 : 32;
  // An empty box is one row, even where its placeholder would wrap.
  const nextHeight = input.value === "" ? 0 : Math.min(input.scrollHeight, max);
  input.style.height = `${Math.max(nextHeight, 22)}px`;
  input.style.overflowY = input.scrollHeight > max ? "auto" : "hidden";
  scheduleRiskPreview();
  scheduleSuggestions();
}

export function currentInputSegment() {
  if (!shared.multilineBatch) return { start: 0, end: input.value.length, value: input.value };
  const cursor = input.selectionStart ?? input.value.length;
  const start = input.value.slice(0, cursor).lastIndexOf("\n") + 1;
  const nextNewline = input.value.indexOf("\n", cursor);
  const end = nextNewline === -1 ? input.value.length : nextNewline;
  return { start, end, value: input.value.slice(start, end) };
}

export function activateAskMode() {
  setMode("ask");
  switchTab(activeTerminalTab().id);
}

function handleNativeKeydown(tab, e) {
  let data = "";
  const key = e.key;
  const lower = key.toLowerCase();

  if (e.ctrlKey && !e.metaKey && !e.altKey) {
    if (lower === "c") data = "\x03";
    else if (lower === "d") data = "\x04";
    else if (lower === "l") data = "\x0c";
    else if (lower === "z") data = "\x1a";
    else if (key === "[") data = "\x1b";
  } else {
    const special = {
      Enter: "\r",
      Backspace: "\x7f",
      Tab: "\t",
      Escape: "\x1b",
      ArrowUp: "\x1b[A",
      ArrowDown: "\x1b[B",
      ArrowRight: "\x1b[C",
      ArrowLeft: "\x1b[D",
      Home: "\x1b[H",
      End: "\x1b[F",
      Delete: "\x1b[3~",
      PageUp: "\x1b[5~",
      PageDown: "\x1b[6~",
    };
    data = special[key] ?? "";
    if (!data && key.length === 1 && !e.metaKey && !e.altKey) data = key;
  }

  if (!data) return;
  e.preventDefault();
  input.value = "";
  resizeCommandInput();
  queueNativeInput(tab, data, data === "\r" || data.length > 1);
}

export function submitCommandInput() {
  void submitCommandInputAsync();
}

async function submitCommandInputAsync() {
  const tab = activeTab();
  if (tab?.type === "native") {
    input.value = "";
    resizeCommandInput();
    queueNativeInput(tab, "\r", true);
    return;
  }
  const value = input.value.trim();
  if (input.disabled) return;
  if (!value) return;
  if (value === "?") {
    input.value = "";
    setMode("idel");
    void suggestWithAi();
    return;
  }
  const terminal = activeInputHistoryTab();
  terminal.history.push(value);
  terminal.histIdx = -1;
  input.value = "";
  resizeCommandInput();
  hideCompletions();
  shared.commandBusy = true;
  syncCommandArea();
  try {
    if (shared.mode === "ask") {
      const idelCommand = idelPromptCommandValue(value);
      if (idelCommand === null) await runAsk(value);
      else if (idelCommand) await runIdelInput(idelCommand);
      else line("Usage: idel> verb.scope param=value", "err");
    } else {
      await runIdelInput(value);
    }
  } finally {
    shared.commandBusy = false;
    syncCommandArea();
    focusActiveInput();
    scheduleSuggestions();
  }
}

async function runIdelInput(value) {
  if (shared.multilineBatch && multilineCommands(value).length > 1) await runMultilineBatch(value);
  else if (isSingleLocalClearCommand(value)) clearTerminalLines(value);
  else if (isWorkflowCommand(value)) await handleWorkflowCommand(value);
  else if (isBatchLine(value)) await runIdel(value);
  else if (parseLearnCommand(value)) await runLearnCommand(value);
  else if (isAskAiCommand(value)) {
    const intent = askAiIntent(value);
    if (intent) await runAsk(intent, "idel> " + value);
    else line('Usage: ask.ai prompt="what you want to do"', "err");
  }
  else if (isEditorCommand(value)) await runEditorCommand(value);
  else await runIdel(value);
}

function completeWord() {
  if (shared.compSel < 0 && (expandShorthand() || afterAnswer(completeWord))) return;
  if (input.value === "" && !shared.completions.length) void showNextCommands();
  else if (shared.completions.length) applyCompletion(shared.completions[Math.max(0, shared.compSel)]);
}

export function initInput() {
  modeIdelBtn.addEventListener("click", () => {
    setMode("idel");
    switchTab(activeTerminalTab().id);
  });
  modeAskBtn.addEventListener("click", () => {
    if (askClaudeUnavailable()) {
      openClaudeSetupDialog({ switchToAsk: true });
      return;
    }
    activateAskMode();
  });
  newTerminalBtn.addEventListener("click", () => createTerminalTab(true));
  newNativeTerminalBtn?.addEventListener("click", () => createNativeTerminalTab(true));
  if (compactInputMedia?.addEventListener) compactInputMedia.addEventListener("change", syncInputPlaceholder);
  else if (compactInputMedia?.addListener) compactInputMedia.addListener(syncInputPlaceholder);
  batchToggle?.addEventListener("click", () => setMultilineBatch(!shared.multilineBatch));
  input.addEventListener("input", () => {
    if (activeTab()?.type === "native") {
      input.value = "";
      return;
    }
    resizeCommandInput();
    void updateCompletions();
  });
  input.addEventListener("keydown", (e) => {
    const tab = activeTab();
    if (tab?.type === "native") {
      handleNativeKeydown(tab, e);
      return;
    }
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "b") {
      e.preventDefault();
      if (!e.repeat) setMultilineBatch(!shared.multilineBatch);
      return;
    }
    if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "c") {
      // With text selected, the key copies where it does so everywhere else.
      if (input.selectionStart !== input.selectionEnd && ctrlCopies()) return;
      if (input.value.length > 0 || !completionsEl.hidden) {
        e.preventDefault();
        input.value = "";
        activeInputHistoryTab().histIdx = -1;
        hideCompletions();
        line("^C", "muted");
      }
      return;
    }
    if (e.key === "Enter") {
      if (shared.multilineBatch) {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          submitCommandInput();
        }
        return;
      }
      e.preventDefault();
      submitCommandInput();
      return;
    }
    if (!completionsEl.hidden && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const n = visibleCompletionCount();
      if (!n) return hideCompletions();
      shared.compSel =
        e.key === "ArrowDown"
          ? shared.compSel < 0
            ? 0
            : (shared.compSel + 1) % n
          : shared.compSel < 0
            ? n - 1
            : (shared.compSel - 1 + n) % n;
      updateCompletionSelection();
      return;
    }
    if ((e.key === "ArrowRight" || e.key === "End" || (e.ctrlKey && e.key.toLowerCase() === "e")) && !e.shiftKey && acceptGhost()) {
      e.preventDefault();
      return;
    }
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      completeWord();
      return;
    }
    if (e.key === "Escape") return hideCompletions();
    if (e.key === "ArrowUp" && completionsEl.hidden) {
      e.preventDefault();
      const terminal = activeInputHistoryTab();
      if (terminal.history.length) {
        terminal.histIdx = terminal.histIdx < 0 ? terminal.history.length - 1 : Math.max(0, terminal.histIdx - 1);
        input.value = terminal.history[terminal.histIdx] ?? "";
        resizeCommandInput();
      }
    }
    if (e.key === "ArrowDown" && completionsEl.hidden) {
      e.preventDefault();
      const terminal = activeInputHistoryTab();
      if (terminal.histIdx >= 0) {
        terminal.histIdx = terminal.histIdx + 1;
        input.value = terminal.histIdx >= terminal.history.length ? ((terminal.histIdx = -1), "") : terminal.history[terminal.histIdx];
        resizeCommandInput();
      }
    }
  });
  input.addEventListener("paste", (e) => {
    const tab = activeTab();
    if (clipboardPasteBlocked()) {
      e.preventDefault();
      showClipboardBlocked("Paste");
      return;
    }
    if (tab?.type !== "native") return;
    const text = e.clipboardData?.getData("text") ?? "";
    if (!text) return;
    e.preventDefault();
    queueNativePaste(tab, text);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submitCommandInput();
  });
}
