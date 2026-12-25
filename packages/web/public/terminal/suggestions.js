// Suggested commands: grey text after the cursor from local history, and the
// next command from AI when asked. A suggestion is only ever typed, never run.

import { askClaudeUnavailable, openClaudeSetupDialog } from "./ai-setup.js";
import { apiFetch } from "./api.js";
import { hideCompletions, showLineChoices, updateCompletions } from "./completion.js";
import { $, input } from "./dom.js";
import { resizeCommandInput, setAiPromptProgress } from "./input.js";
import { line } from "./output.js";
import { shared } from "./state.js";
import { activeTab } from "./tabs.js";

const ghostTyped = $("ghost-typed");
const ghostRest = $("ghost-rest");
const askNextBtn = $("ask-next");
let suggestions = [];
let suggestTimer;
let suggestSeq = 0;

export function initSuggestions() {
  askNextBtn?.addEventListener("click", () => void suggestWithAi());
  for (const event of ["keyup", "click", "focus", "blur"]) input.addEventListener(event, drawGhost);
  // Touch keyboards have no → key. Elsewhere the text lets clicks through.
  ghostRest?.addEventListener("mousedown", (event) => {
    event.preventDefault();
    if (!acceptGhost()) expandShorthand();
  });
}

/** Ask for suggestions for the current line, shortly after typing pauses. */
export function scheduleSuggestions() {
  clearTimeout(suggestTimer);
  const seq = ++suggestSeq;
  const typed = input.value;
  // What still fits stays on screen while the server answers.
  suggestions = suggestions.filter(({ command }) => typed !== "" && command !== typed && command.startsWith(typed));
  drawGhost();
  if (!canSuggest()) return;
  suggestTimer = setTimeout(async () => {
    const found = await fetchSuggestions(typed);
    if (seq !== suggestSeq) return;
    suggestions = found;
    drawGhost();
  }, 60);
}

/** Tab on an empty line lists what usually comes next. */
export async function showNextCommands() {
  const found = await fetchSuggestions("");
  if (input.value === "" && canSuggest()) showLineChoices(found.map(({ command }) => command));
}

/** → or End: type the rest of the grey text. */
export function acceptGhost() {
  const best = shownSuggestion();
  if (best === undefined || !best.command.startsWith(input.value)) return false;
  setLine(best.command);
  return true;
}

/** Tab: turn `touch a.txt` into the full command. */
export function expandShorthand() {
  const best = shownSuggestion();
  if (best?.reason !== "shorthand") return false;
  setLine(best.command.includes("=") ? best.command : `${best.command} `);
  void updateCompletions();
  return true;
}

/** Ask the AI provider what to run next. It gets recent commands, not their output. */
export async function suggestWithAi() {
  if (shared.aiPromptBusy || shared.commandBusy || !canSuggest()) return;
  if (askClaudeUnavailable()) return openClaudeSetupDialog({ switchToAsk: false });
  const typed = input.value;
  hideCompletions();
  setAiPromptProgress(true, "Asking for the next command");
  let commands = [];
  try {
    const res = await apiFetch("/api/suggest/ai", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ line: typed, ...(shared.activeAiProvider ? { provider: shared.activeAiProvider } : {}) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    commands = body.commands ?? [];
    if (!commands.length) line("AI has no suggestion for what comes next.", "muted");
  } catch (err) {
    line("AI suggestion failed: " + (err?.message ?? String(err)), "err");
  } finally {
    setAiPromptProgress(false);
  }
  if (commands.length) {
    setLine(commands[0]);
    if (commands.length > 1) showLineChoices(commands);
  }
  input.focus();
}

async function fetchSuggestions(typed) {
  try {
    const res = await apiFetch("/api/suggest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ line: typed }),
    });
    return res.ok ? (await res.json()).suggestions : [];
  } catch {
    return [];
  }
}

function canSuggest() {
  return shared.mode === "idel" && !shared.multilineBatch && activeTab()?.type === "terminal";
}

function shownSuggestion() {
  const [best] = suggestions;
  const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
  return best?.confident && atEnd && canSuggest() && !input.disabled ? best : undefined;
}

function setLine(value) {
  input.value = value;
  input.setSelectionRange(value.length, value.length);
  hideCompletions();
  resizeCommandInput();
  input.focus();
}

function drawGhost() {
  if (!ghostTyped || !ghostRest) return;
  const typed = input.value;
  const best = document.activeElement === input ? shownSuggestion() : undefined;
  let rest = "";
  if (best !== undefined && best.command !== typed) {
    rest = best.command.startsWith(typed) ? best.command.slice(typed.length) : `  ⇥ ${best.command}`;
  }
  ghostTyped.textContent = typed;
  ghostRest.textContent = rest;
  // Beside a line that wraps or scrolls, the grey text would land in the wrong place.
  if (rest !== "" && ghostTyped.offsetWidth > input.clientWidth - 24) ghostRest.textContent = rest = "";
  input.classList.toggle("has-ghost", rest !== "");
}
