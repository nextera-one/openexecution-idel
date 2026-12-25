// The file editor tab.

import { apiFetch } from "./api.js";
import { refreshLogs } from "./audit-log.js";
import { parseIdelLine } from "../text/command-line.js";
import { form } from "./dom.js";
import { highlightPieces, languageForPath } from "../text/highlight.js";
import { renderOutcome } from "./outcome.js";
import { drawPieces } from "./markdown.js";
import { line } from "./output.js";
import { shared } from "./state.js";
import { closeTab, renderTabs, switchTab, tabs } from "./tabs.js";

export async function runEditorCommand(command) {
  const parsed = parseIdelLine(command);
  const file = parsed.params.file ?? parsed.params.path;
  line("idel> " + command, "cmd");
  if (!file) {
    line("open.editor requires file=<path>", "err");
    return;
  }
  try {
    const res = await apiFetch("/api/editor/open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      line("Editor error: " + (body.error ?? `HTTP ${res.status}`), "err");
      return;
    }
    renderInlineEditor(body.file, body.content ?? "", body.language ?? languageForPath(body.file));
  } catch (err) {
    line("Editor error: " + (err?.message ?? String(err)), "err");
  } finally {
    void refreshLogs();
  }
}

function renderInlineEditor(file, content, language) {
  const existing = tabs.find((tab) => tab.type === "editor" && tab.editorState?.file === file);
  if (existing) {
    switchTab(existing.id);
    return;
  }

  const pane = document.createElement("section");
  pane.className = "editor-workspace editor-card";
  pane.hidden = true;
  form.parentNode.insertBefore(pane, form);
  const tab = {
    id: `tab-${shared.nextTabId++}`,
    type: "editor",
    title: file,
    pane,
    dirty: false,
    editorState: undefined,
  };
  pane.id = `${tab.id}-panel`;
  pane.setAttribute("role", "region");
  pane.setAttribute("aria-labelledby", tab.id);
  tabs.push(tab);

  const card = pane;

  const state = {
    file,
    language: language || languageForPath(file),
    clean: content,
    saving: false,
    history: [{ value: content, start: 0, end: 0 }],
    historyIndex: 0,
    applyingHistory: false,
  };
  tab.editorState = state;

  const head = document.createElement("div");
  head.className = "editor-head";
  const title = document.createElement("div");
  title.className = "editor-title";
  title.textContent = file;
  const meta = document.createElement("span");
  meta.className = "editor-lang";
  meta.textContent = state.language;
  const status = document.createElement("span");
  status.className = "editor-status";
  status.textContent = "opened";
  const tools = document.createElement("div");
  tools.className = "editor-tools";
  const undo = editorButton("Undo");
  const redo = editorButton("Redo");
  const save = editorButton("Save");
  const saveAs = editorButton("Save As");
  const find = editorButton("Find");
  const reload = editorButton("Reload");
  const close = editorButton("Close");
  tools.append(undo, redo, save, saveAs, find, reload, close);
  head.append(title, meta, status, tools);

  const findBar = document.createElement("div");
  findBar.className = "editor-findbar";
  findBar.hidden = true;
  const findInput = editorFindInput("Find");
  const replaceInput = editorFindInput("Replace");
  const matchInfo = document.createElement("span");
  matchInfo.className = "editor-match";
  matchInfo.textContent = "0/0";
  const prevMatch = editorButton("Prev");
  const nextMatch = editorButton("Next");
  const replaceOne = editorButton("Replace");
  const replaceAll = editorButton("All");
  const caseToggle = editorButton("Aa");
  caseToggle.setAttribute("aria-pressed", "false");
  const closeFind = editorButton("Close");
  findBar.append(
    findInput,
    replaceInput,
    matchInfo,
    prevMatch,
    nextMatch,
    replaceOne,
    replaceAll,
    caseToggle,
    closeFind,
  );

  const shell = document.createElement("div");
  shell.className = "editor-shell";
  const pre = document.createElement("pre");
  pre.className = "editor-highlight";
  const code = document.createElement("code");
  pre.appendChild(code);
  const ta = document.createElement("textarea");
  ta.className = "editor-input";
  ta.spellcheck = false;
  ta.autocapitalize = "off";
  ta.autocomplete = "off";
  ta.setAttribute("aria-label", `Editor for ${file}`);
  ta.value = content;
  shell.append(pre, ta);

  const setDirty = () => {
    const dirty = ta.value !== state.clean;
    tab.dirty = dirty;
    card.classList.toggle("dirty", dirty);
    status.textContent = dirty ? "modified" : "saved";
    updateHistoryButtons();
    renderTabs();
  };
  const syncHighlight = () => {
    drawPieces(code, [...highlightPieces(ta.value, state.language), { text: "\n", cls: "" }]);
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
  };
  const setContent = (next, nextLanguage = state.language) => {
    state.clean = next;
    state.language = nextLanguage;
    meta.textContent = state.language;
    ta.value = next;
    resetHistory(next);
    syncHighlight();
    setDirty();
  };

  ta.addEventListener("input", () => {
    recordHistory();
    syncHighlight();
    setDirty();
    updateFindInfo();
  });
  ta.addEventListener("scroll", () => {
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
  });
  ta.addEventListener("select", updateFindInfo);
  ta.addEventListener("mouseup", updateFindInfo);
  ta.addEventListener("keyup", updateFindInfo);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      ta.setRangeText("  ", start, end, "end");
      ta.dispatchEvent(new Event("input"));
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (e.shiftKey) void saveEditorAs();
      else void saveEditorBuffer();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      showFind();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "h") {
      e.preventDefault();
      showFind(true);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (!findBar.hidden) hideFind();
      else closeEditor();
    }
  });

  async function saveEditorBuffer(targetFile = state.file) {
    if (state.saving) return;
    const file = String(targetFile ?? "").trim();
    if (!file) {
      line("Editor save failed: file path is required", "err");
      return;
    }
    state.saving = true;
    status.textContent = "saving";
    save.disabled = saveAs.disabled = reload.disabled = true;
    try {
      const res = await apiFetch("/api/editor/save", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file, content: ta.value }),
      });
      const outcome = await res.json().catch(() => ({}));
      if (!res.ok) {
        status.textContent = "save failed";
        line("Editor save failed: " + (outcome.error ?? `HTTP ${res.status}`), "err");
        return;
      }
      if (outcome.record?.result === "success") {
        state.file = file;
        state.language = languageForPath(file);
        state.clean = ta.value;
        title.textContent = state.file;
        tab.title = state.file;
        tab.editorState = state;
        meta.textContent = state.language;
        ta.setAttribute("aria-label", `Editor for ${state.file}`);
        syncHighlight();
        status.textContent = "saved";
        setDirty();
      } else {
        status.textContent = "save blocked";
        renderOutcome(outcome);
      }
      void refreshLogs();
    } catch (err) {
      status.textContent = "save failed";
      line("Editor save failed: " + (err?.message ?? String(err)), "err");
    } finally {
      state.saving = false;
      save.disabled = saveAs.disabled = reload.disabled = false;
    }
  }

  async function saveEditorAs() {
    const next = prompt("Save as", state.file);
    if (next === null) return;
    await saveEditorBuffer(next);
  }

  async function reloadEditorBuffer() {
    if (ta.value !== state.clean && !confirm(`Discard unsaved changes to ${state.file}?`)) return;
    status.textContent = "loading";
    try {
      const res = await apiFetch("/api/editor/open", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file: state.file }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        status.textContent = "reload failed";
        line("Editor reload failed: " + (body.error ?? `HTTP ${res.status}`), "err");
        return;
      }
      setContent(body.content ?? "", body.language ?? languageForPath(state.file));
      status.textContent = "reloaded";
      updateFindInfo();
      void refreshLogs();
    } catch (err) {
      status.textContent = "reload failed";
      line("Editor reload failed: " + (err?.message ?? String(err)), "err");
    }
  }

  function closeEditor() {
    closeTab(tab);
  }

  function resetHistory(value) {
    state.history = [{ value, start: ta.selectionStart, end: ta.selectionEnd }];
    state.historyIndex = 0;
    updateHistoryButtons();
  }

  function recordHistory() {
    if (state.applyingHistory) return;
    const current = state.history[state.historyIndex];
    if (current?.value === ta.value) return;
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push({
      value: ta.value,
      start: ta.selectionStart,
      end: ta.selectionEnd,
    });
    if (state.history.length > 120) state.history.shift();
    state.historyIndex = state.history.length - 1;
    updateHistoryButtons();
  }

  function applyHistory(index) {
    const snapshot = state.history[index];
    if (!snapshot) return;
    state.applyingHistory = true;
    state.historyIndex = index;
    ta.value = snapshot.value;
    syncHighlight();
    setDirty();
    updateFindInfo();
    ta.focus();
    ta.setSelectionRange(snapshot.start, snapshot.end);
    state.applyingHistory = false;
  }

  function updateHistoryButtons() {
    undo.disabled = state.historyIndex <= 0;
    redo.disabled = state.historyIndex >= state.history.length - 1;
  }

  function runEditCommand(command) {
    ta.focus();
    if (command === "undo") applyHistory(Math.max(0, state.historyIndex - 1));
    if (command === "redo") applyHistory(Math.min(state.history.length - 1, state.historyIndex + 1));
  }

  function showFind(focusReplace = false) {
    const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (!focusReplace && selected && !selected.includes("\n")) findInput.value = selected;
    findBar.hidden = false;
    updateFindInfo();
    (focusReplace ? replaceInput : findInput).focus();
    (focusReplace ? replaceInput : findInput).select();
  }

  function hideFind() {
    findBar.hidden = true;
    ta.focus();
  }

  function currentFindQuery() {
    return {
      query: findInput.value,
      caseSensitive: caseToggle.getAttribute("aria-pressed") === "true",
    };
  }

  function findMatches() {
    const { query, caseSensitive } = currentFindQuery();
    if (!query) return [];
    const source = caseSensitive ? ta.value : ta.value.toLowerCase();
    const needle = caseSensitive ? query : query.toLowerCase();
    const matches = [];
    let index = 0;
    while (index <= source.length) {
      const found = source.indexOf(needle, index);
      if (found === -1) break;
      matches.push({ start: found, end: found + query.length });
      index = found + Math.max(query.length, 1);
    }
    return matches;
  }

  function selectedMatchIndex(matches) {
    return matches.findIndex((m) => m.start === ta.selectionStart && m.end === ta.selectionEnd);
  }

  function updateFindInfo() {
    if (findBar.hidden) return;
    const matches = findMatches();
    const idx = selectedMatchIndex(matches);
    matchInfo.textContent = matches.length ? `${idx >= 0 ? idx + 1 : 0}/${matches.length}` : "0/0";
  }

  function selectMatch(match) {
    if (!match) {
      updateFindInfo();
      return;
    }
    ta.focus();
    ta.setSelectionRange(match.start, match.end);
    const lineHeight = Number.parseFloat(getComputedStyle(ta).lineHeight) || 20;
    const before = ta.value.slice(0, match.start);
    const row = before.split("\n").length - 1;
    ta.scrollTop = Math.max(0, row * lineHeight - ta.clientHeight / 2);
    pre.scrollTop = ta.scrollTop;
    updateFindInfo();
  }

  function findNextMatch(reverse = false) {
    const matches = findMatches();
    if (!matches.length) {
      updateFindInfo();
      return;
    }
    const selected = selectedMatchIndex(matches);
    let nextIndex;
    if (selected >= 0) {
      nextIndex = reverse
        ? (selected - 1 + matches.length) % matches.length
        : (selected + 1) % matches.length;
    } else if (reverse) {
      nextIndex = matches.findLastIndex((m) => m.start < ta.selectionStart);
      if (nextIndex < 0) nextIndex = matches.length - 1;
    } else {
      nextIndex = matches.findIndex((m) => m.start >= ta.selectionEnd);
      if (nextIndex < 0) nextIndex = 0;
    }
    selectMatch(matches[nextIndex]);
  }

  function selectedTextMatchesQuery() {
    const { query, caseSensitive } = currentFindQuery();
    if (!query || ta.selectionStart === ta.selectionEnd) return false;
    const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    return caseSensitive
      ? selected === query
      : selected.toLowerCase() === query.toLowerCase();
  }

  function replaceCurrentMatch() {
    if (!selectedTextMatchesQuery()) {
      findNextMatch(false);
      return;
    }
    const start = ta.selectionStart;
    ta.setRangeText(replaceInput.value, ta.selectionStart, ta.selectionEnd, "select");
    ta.setSelectionRange(start, start + replaceInput.value.length);
    ta.dispatchEvent(new Event("input"));
    findNextMatch(false);
  }

  function replaceEveryMatch() {
    const matches = findMatches();
    if (!matches.length) {
      updateFindInfo();
      return;
    }
    let next = "";
    let offset = 0;
    for (const match of matches) {
      next += ta.value.slice(offset, match.start) + replaceInput.value;
      offset = match.end;
    }
    next += ta.value.slice(offset);
    ta.focus();
    ta.setRangeText(next, 0, ta.value.length, "end");
    ta.dispatchEvent(new Event("input"));
  }

  findInput.addEventListener("input", updateFindInfo);
  replaceInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      replaceCurrentMatch();
    }
  });
  findInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      findNextMatch(e.shiftKey);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      hideFind();
    }
  });
  prevMatch.addEventListener("click", () => findNextMatch(true));
  nextMatch.addEventListener("click", () => findNextMatch(false));
  replaceOne.addEventListener("click", replaceCurrentMatch);
  replaceAll.addEventListener("click", replaceEveryMatch);
  caseToggle.addEventListener("click", () => {
    const pressed = caseToggle.getAttribute("aria-pressed") === "true";
    caseToggle.setAttribute("aria-pressed", String(!pressed));
    caseToggle.classList.toggle("active", !pressed);
    updateFindInfo();
  });
  closeFind.addEventListener("click", hideFind);

  undo.addEventListener("click", () => runEditCommand("undo"));
  redo.addEventListener("click", () => runEditCommand("redo"));
  save.addEventListener("click", () => void saveEditorBuffer());
  saveAs.addEventListener("click", () => void saveEditorAs());
  find.addEventListener("click", () => showFind());
  reload.addEventListener("click", () => void reloadEditorBuffer());
  close.addEventListener("click", closeEditor);

  pane.append(head, findBar, shell);
  syncHighlight();
  setDirty();
  switchTab(tab.id);
  ta.focus();
}

function editorButton(label) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "editor-btn";
  btn.textContent = label;
  btn.title = label;
  return btn;
}

function editorFindInput(label) {
  const field = document.createElement("input");
  field.type = "text";
  field.className = "editor-find-input";
  field.placeholder = label;
  field.setAttribute("aria-label", label);
  return field;
}
