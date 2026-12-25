// Which earlier questions and answers are sent along with a new one.

import {
  keepTurns,
  newTurn,
  readTurns,
  requestWithTurns,
  turnSummary,
  turnTime,
  turnsToSend,
  withAnswer,
  withEvent,
} from "../text/ask-context.js";
import { $, askContextDialog, askContextModeButtons, askContextPick } from "./dom.js";
import { shared } from "./state.js";
import { storageGet, storageRemove, storageSet } from "./storage.js";

const askContextCount = $("ask-context-count");
const askContextList = $("ask-context-list");
const askContextEmpty = $("ask-context-empty");
const askContextDialogCount = $("ask-context-dialog-count");
const ASK_CONTEXT_MODE_KEY = "idel.ask.contextMode";
const ASK_CONTEXT_SELECTED_KEY = "idel.ask.contextSelected";
const ASK_TRANSCRIPT_KEY = "idel.ask.transcript";
const ASK_CONTEXT_MODES = new Set(["none", "auto", "all", "selected"]);
let askContextMode = "none";
let askContextSelected = new Set();

export function loadAskContextState() {
  const modeValue = storageGet(ASK_CONTEXT_MODE_KEY);
  askContextMode = ASK_CONTEXT_MODES.has(modeValue) ? modeValue : "none";
  try {
    const ids = JSON.parse(storageGet(ASK_CONTEXT_SELECTED_KEY) || "[]");
    askContextSelected = new Set(Array.isArray(ids) ? ids.map(String) : []);
  } catch {
    askContextSelected = new Set();
  }
  shared.askTranscript = readTurns(storageGet(ASK_TRANSCRIPT_KEY));
  pruneAskContextSelection();
  syncAskContextUi();
}

function saveAskTranscript() {
  shared.askTranscript = keepTurns(shared.askTranscript);
  pruneAskContextSelection();
  storageSet(ASK_TRANSCRIPT_KEY, JSON.stringify(shared.askTranscript));
  storageSet(ASK_CONTEXT_SELECTED_KEY, JSON.stringify([...askContextSelected]));
  syncAskContextUi();
}

function pruneAskContextSelection() {
  const known = new Set(shared.askTranscript.map((turn) => turn.id));
  askContextSelected = new Set([...askContextSelected].filter((id) => known.has(id)));
}

export function setAskContextMode(next, persist = true) {
  askContextMode = ASK_CONTEXT_MODES.has(next) ? next : "none";
  if (persist) storageSet(ASK_CONTEXT_MODE_KEY, askContextMode);
  syncAskContextUi();
}

function syncAskContextUi() {
  for (const btn of askContextModeButtons) {
    const active = btn.dataset.askContextMode === askContextMode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
  const selectedCount = askContextSelected.size;
  const savedCount = shared.askTranscript.length;
  if (askContextPick) askContextPick.disabled = savedCount === 0;
  if (askContextCount) {
    askContextCount.textContent =
      askContextMode === "all"
        ? `${savedCount} saved`
        : askContextMode === "auto"
          ? `${savedCount} saved`
        : askContextMode === "selected"
          ? `${selectedCount} picked`
          : `${savedCount} saved`;
  }
  renderAskContextDialog();
}

export function beginAskTranscriptTurn(question) {
  const turn = newTurn(question);
  shared.askTranscript.push(turn);
  saveAskTranscript();
  return turn;
}

export function appendAskTurnAnswer(turn, text) {
  updateAskTurn(turn, (saved) => withAnswer(saved, text));
}

export function appendAskTurnEvent(turn, text) {
  updateAskTurn(turn, (saved) => withEvent(saved, text));
}

function updateAskTurn(turn, change) {
  if (!turn) return;
  shared.askTranscript = shared.askTranscript.map((saved) => (saved.id === turn.id ? change(saved) : saved));
  saveAskTranscript();
}

export function askContextTurnsForRequest(intent) {
  return turnsToSend(shared.askTranscript, askContextMode, [...askContextSelected], intent);
}

export const buildAskIntentWithContext = requestWithTurns;
export const formatAskTurnTime = turnTime;

export function openAskContextDialog() {
  renderAskContextDialog();
  if (!askContextDialog) return;
  if (typeof askContextDialog.showModal === "function") askContextDialog.showModal();
  else askContextDialog.setAttribute("open", "");
}

export function closeAskContextDialog() {
  if (!askContextDialog) return;
  if (typeof askContextDialog.close === "function" && askContextDialog.open) askContextDialog.close();
  else askContextDialog.removeAttribute("open");
}

function renderAskContextDialog() {
  if (!askContextList || !askContextEmpty) return;
  const turns = shared.askTranscript.slice().reverse();
  askContextList.innerHTML = "";
  askContextEmpty.hidden = turns.length > 0;
  for (const turn of turns) {
    const label = document.createElement("label");
    label.className = "ask-context-item";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = askContextSelected.has(turn.id);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) askContextSelected.add(turn.id);
      else askContextSelected.delete(turn.id);
      storageSet(ASK_CONTEXT_SELECTED_KEY, JSON.stringify([...askContextSelected]));
      syncAskContextUi();
    });
    const body = document.createElement("span");
    body.className = "ask-context-item-body";
    const head = document.createElement("span");
    head.className = "ask-context-item-head";
    head.textContent = `${turnTime(turn)} · ${turn.question}`;
    const summary = document.createElement("small");
    summary.textContent = turnSummary(turn);
    body.append(head, summary);
    label.append(checkbox, body);
    askContextList.appendChild(label);
  }
  if (askContextDialogCount) {
    askContextDialogCount.textContent = `${askContextSelected.size} selected · ${shared.askTranscript.length} saved`;
  }
}

export function selectAllAskContext() {
  askContextSelected = new Set(shared.askTranscript.map((turn) => turn.id));
  storageSet(ASK_CONTEXT_SELECTED_KEY, JSON.stringify([...askContextSelected]));
  setAskContextMode("selected");
  renderAskContextDialog();
}

export function clearAskContextSelection() {
  askContextSelected = new Set();
  storageSet(ASK_CONTEXT_SELECTED_KEY, "[]");
  setAskContextMode("selected");
  renderAskContextDialog();
}

export function clearAskContextMemory() {
  shared.askTranscript = [];
  askContextSelected = new Set();
  storageRemove(ASK_TRANSCRIPT_KEY);
  storageSet(ASK_CONTEXT_SELECTED_KEY, "[]");
  setAskContextMode("none");
  renderAskContextDialog();
}
