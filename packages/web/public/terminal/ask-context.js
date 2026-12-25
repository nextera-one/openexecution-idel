// Which earlier questions and answers are sent along with a new one.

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
const ASK_CONTEXT_LIMIT = 20;
const ASK_CONTEXT_MAX_CHARS = 24000;
const ASK_TURN_MAX_CHARS = 5000;
const ASK_AUTO_CONTEXT_LIMIT = 8;
const ASK_AUTO_CONTEXT_STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "also",
  "and",
  "answer",
  "because",
  "before",
  "continue",
  "could",
  "from",
  "have",
  "into",
  "last",
  "make",
  "more",
  "need",
  "please",
  "prev",
  "previous",
  "question",
  "that",
  "the",
  "then",
  "there",
  "this",
  "use",
  "what",
  "when",
  "with",
  "would",
  "write",
  "you",
]);
let askContextMode = "none";
let askContextSelected = new Set();

function clipAskText(value, limit = ASK_TURN_MAX_CHARS) {
  const text = String(value ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 80).trimEnd()}\n... clipped ${text.length - limit + 80} character(s)`;
}

export function loadAskContextState() {
  const modeValue = storageGet(ASK_CONTEXT_MODE_KEY);
  askContextMode = ASK_CONTEXT_MODES.has(modeValue) ? modeValue : "none";
  try {
    const ids = JSON.parse(storageGet(ASK_CONTEXT_SELECTED_KEY) || "[]");
    askContextSelected = new Set(Array.isArray(ids) ? ids.map(String) : []);
  } catch {
    askContextSelected = new Set();
  }
  try {
    const raw = JSON.parse(storageGet(ASK_TRANSCRIPT_KEY) || "[]");
    shared.askTranscript = Array.isArray(raw) ? raw.map(normalizeAskTurn).filter(Boolean).slice(-ASK_CONTEXT_LIMIT) : [];
  } catch {
    shared.askTranscript = [];
  }
  pruneAskContextSelection();
  syncAskContextUi();
}

function normalizeAskTurn(turn) {
  if (!turn || typeof turn !== "object") return null;
  const id = String(turn.id || "");
  const question = clipAskText(turn.question || "", 1600);
  if (!id || !question) return null;
  return {
    id,
    createdAt: Number(turn.createdAt || Date.now()),
    question,
    answer: clipAskText(turn.answer || "", ASK_TURN_MAX_CHARS),
    events: Array.isArray(turn.events) ? turn.events.map((item) => clipAskText(item, 900)).filter(Boolean).slice(-10) : [],
  };
}

function saveAskTranscript() {
  shared.askTranscript = shared.askTranscript.map(normalizeAskTurn).filter(Boolean).slice(-ASK_CONTEXT_LIMIT);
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
  const turn = {
    id: `ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    question: clipAskText(question, 1600),
    answer: "",
    events: [],
  };
  shared.askTranscript.push(turn);
  saveAskTranscript();
  return turn;
}

export function appendAskTurnAnswer(turn, text) {
  if (!turn || !text) return;
  const target = shared.askTranscript.find((item) => item.id === turn.id) ?? turn;
  target.answer = clipAskText([target.answer, String(text).trim()].filter(Boolean).join("\n\n"));
  saveAskTranscript();
}

export function appendAskTurnEvent(turn, text) {
  if (!turn || !text) return;
  const target = shared.askTranscript.find((item) => item.id === turn.id) ?? turn;
  target.events.push(clipAskText(text, 900));
  target.events = target.events.slice(-10);
  saveAskTranscript();
}

export function askContextTurnsForRequest(intent = "") {
  if (askContextMode === "none") return [];
  if (askContextMode === "auto") return autoAskContextTurns(intent);
  if (askContextMode === "all") return shared.askTranscript.slice(-ASK_CONTEXT_LIMIT);
  if (askContextMode === "selected") {
    return shared.askTranscript.filter((turn) => askContextSelected.has(turn.id)).slice(-ASK_CONTEXT_LIMIT);
  }
  return [];
}

function autoAskContextTurns(intent) {
  const turns = shared.askTranscript.slice(-ASK_CONTEXT_LIMIT);
  if (!turns.length) return [];
  const queryKeywords = askContextKeywords(intent);
  const continuationHint = /\b(continue|again|previous|prior|last|same|that|this|it|answer|above|ontiue)\b/i.test(intent);
  if (!queryKeywords.size && continuationHint) return turns.slice(-Math.min(4, ASK_AUTO_CONTEXT_LIMIT));
  if (!queryKeywords.size) return [];

  const now = Date.now();
  const scored = turns
    .map((turn, index) => {
      const haystack = askContextKeywords([turn.question, turn.answer, ...(turn.events ?? [])].join("\n"));
      let overlap = 0;
      for (const keyword of queryKeywords) {
        if (haystack.has(keyword)) overlap += 1;
      }
      const ageHours = Math.max(0, (now - Number(turn.createdAt || now)) / 36e5);
      const recency = Math.max(0, 1 - ageHours / 168);
      const score = overlap * 10 + recency + index / 1000;
      return { turn, overlap, score };
    })
    .filter((item) => item.overlap > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, ASK_AUTO_CONTEXT_LIMIT)
    .map((item) => item.turn);

  if (!scored.length && continuationHint) return turns.slice(-Math.min(4, ASK_AUTO_CONTEXT_LIMIT));
  return scored.sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
}

function askContextKeywords(value) {
  const words = String(value ?? "").toLowerCase().match(/[a-z0-9_.-]{3,}/g) ?? [];
  const keywords = new Set();
  for (const word of words) {
    const normalized = word.replace(/^[_.-]+|[_.-]+$/g, "");
    if (!normalized || ASK_AUTO_CONTEXT_STOP_WORDS.has(normalized)) continue;
    keywords.add(normalized);
  }
  return keywords;
}

export function buildAskIntentWithContext(intent, turns = askContextTurnsForRequest(intent)) {
  if (!turns.length) return intent;
  const blocks = [];
  let total = 0;
  for (const turn of turns.slice().reverse()) {
    const block = formatAskTurnForContext(turn);
    if (!block) continue;
    if (total + block.length > ASK_CONTEXT_MAX_CHARS) break;
    blocks.unshift(block);
    total += block.length;
  }
  if (!blocks.length) return intent;
  return [
    "You are continuing an Ask AI conversation in the IDEL web terminal.",
    "Use the prior conversation only when it is relevant. The latest user request appears after END PRIOR CONVERSATION.",
    "PRIOR CONVERSATION",
    blocks.join("\n\n"),
    "END PRIOR CONVERSATION",
    "Latest user request:",
    intent,
  ].join("\n\n");
}

function formatAskTurnForContext(turn) {
  const parts = [`User: ${clipAskText(turn.question, 1600)}`];
  if (turn.answer) parts.push(`Assistant: ${clipAskText(turn.answer, ASK_TURN_MAX_CHARS)}`);
  if (turn.events?.length) parts.push(`Runtime events:\n${turn.events.map((item) => `- ${item}`).join("\n")}`);
  return parts.join("\n");
}

function askTurnSummary(turn) {
  return clipAskText(turn.answer || turn.events?.join("\n") || "(no answer captured yet)", 260);
}

export function formatAskTurnTime(turn) {
  try {
    return new Date(turn.createdAt).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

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
    head.textContent = `${formatAskTurnTime(turn)} · ${turn.question}`;
    const summary = document.createElement("small");
    summary.textContent = askTurnSummary(turn);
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
