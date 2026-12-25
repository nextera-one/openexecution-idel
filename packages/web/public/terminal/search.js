// Search across terminals and AI answers.

import { formatAskTurnTime } from "./ask-context.js";
import { copyLineText } from "./clipboard.js";
import { parseIdelLine } from "../text/command-line.js";
import { searchRecords } from "../text/search.js";
import { $ } from "./dom.js";
import { focusActiveInput } from "./input.js";
import { commandFromLineText, terminalLines } from "./output.js";
import { shared } from "./state.js";
import { switchTab, tabs } from "./tabs.js";

const searchDialog = $("search-dialog");
const searchOpen = $("search-open");
const searchClose = $("search-close");
const searchInput = $("search-input");
const searchCase = $("search-case");
const searchRegex = $("search-regex");
const searchScopeButtons = Array.from(document.querySelectorAll("[data-search-scope]"));
const searchResultsEl = $("search-results");
const searchEmpty = $("search-empty");
const searchCount = $("search-count");
const SEARCH_SCOPES = new Set(["all", "ai-prompt", "ai-answer", "idel-command", "idel-reply"]);
let searchScope = "all";
let searchCaseSensitive = false;
let searchUseRegex = false;
let searchResults = [];
let searchFocusedLine = null;
let searchFocusTimer = 0;

export function initAdvancedSearch() {
  searchOpen?.addEventListener("click", openAdvancedSearch);
  searchClose?.addEventListener("click", closeAdvancedSearch);
  searchInput?.addEventListener("input", renderAdvancedSearch);
  searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeAdvancedSearch();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const firstLive = searchResults.find((result) => result.node);
      if (firstLive) goToSearchResult(firstLive);
    }
  });
  searchCase?.addEventListener("click", () => {
    searchCaseSensitive = !searchCaseSensitive;
    renderAdvancedSearch();
  });
  searchRegex?.addEventListener("click", () => {
    searchUseRegex = !searchUseRegex;
    renderAdvancedSearch();
  });
  for (const btn of searchScopeButtons) {
    btn.addEventListener("click", () => {
      setSearchScope(btn.dataset.searchScope);
      renderAdvancedSearch();
    });
  }
  searchDialog?.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeAdvancedSearch();
  });
  searchDialog?.addEventListener("click", (e) => {
    if (e.target === searchDialog) closeAdvancedSearch();
  });
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === "f") {
      e.preventDefault();
      openAdvancedSearch();
    }
  });
  syncSearchControls();
}

export function openAdvancedSearch() {
  if (!searchDialog) return;
  if (typeof searchDialog.showModal === "function") searchDialog.showModal();
  else searchDialog.setAttribute("open", "");
  renderAdvancedSearch();
  searchInput?.focus();
  searchInput?.select?.();
}

function closeAdvancedSearch(options = {}) {
  if (!searchDialog) return;
  if (typeof searchDialog.close === "function" && searchDialog.open) searchDialog.close();
  else searchDialog.removeAttribute("open");
  if (options.focus !== false) focusActiveInput();
}

function setSearchScope(scope) {
  searchScope = SEARCH_SCOPES.has(scope) ? scope : "all";
}

function syncSearchControls() {
  for (const btn of searchScopeButtons) {
    const active = btn.dataset.searchScope === searchScope;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
  searchCase?.classList.toggle("active", searchCaseSensitive);
  searchCase?.setAttribute("aria-pressed", String(searchCaseSensitive));
  searchRegex?.classList.toggle("active", searchUseRegex);
  searchRegex?.setAttribute("aria-pressed", String(searchUseRegex));
}

function renderAdvancedSearch() {
  if (!searchResultsEl) return;
  syncSearchControls();
  searchResultsEl.replaceChildren();
  const found = searchRecords(collectSearchRecords(), searchInput?.value ?? "", {
    matchCase: searchCaseSensitive,
    regex: searchUseRegex,
  });
  searchResults = found.results;
  if (searchCount) searchCount.textContent = `${found.total} result${found.total === 1 ? "" : "s"}`;
  setSearchEmpty(found.error);
  for (const result of searchResults) searchResultsEl.appendChild(renderSearchResult(result));
}

function setSearchEmpty(text) {
  if (!searchEmpty) return;
  searchEmpty.textContent = text;
  searchEmpty.hidden = text === "";
}

function collectSearchRecords() {
  return [
    ...collectTerminalSearchRecords(),
    ...collectAskTranscriptSearchRecords(),
  ].filter((record) => searchScope === "all" || record.source === searchScope);
}

function collectAskTranscriptSearchRecords() {
  const records = [];
  for (const turn of shared.askTranscript.slice().reverse()) {
    const detail = formatAskTurnTime(turn) || "saved AI memory";
    if (turn.question) {
      records.push({
        source: "ai-prompt",
        title: "AI prompt",
        detail,
        text: turn.question,
      });
    }
    if (turn.answer) {
      records.push({
        source: "ai-answer",
        title: "AI answer",
        detail,
        text: turn.answer,
      });
    }
  }
  return records;
}

function collectTerminalSearchRecords() {
  const records = [];
  for (const tab of tabs) {
    if (tab.type !== "terminal") continue;
    const lines = terminalLines(tab.pane);
    let segment = "";
    for (let i = 0; i < lines.length; i++) {
      const node = lines[i];
      const text = searchableLineText(node).trim();
      if (!text) continue;
      const classes = node.classList;

      if (classes.contains("cmd")) {
        const command = commandFromLineText(text);
        const isAiCommand = text.startsWith("?") || isAskCommandText(command);
        if (!text.startsWith("?")) {
          records.push(searchRecord("idel-command", text, tab, node, i));
        }
        segment = isAiCommand ? "ai" : "idel";
        continue;
      }

      const batchCommand = batchCommandFromLineText(text);
      if (batchCommand) {
        records.push(searchRecord("idel-command", text, tab, node, i));
        segment = "idel";
        continue;
      }

      if (classes.contains("ask")) {
        segment = "ai";
        continue;
      }
      if (classes.contains("ai-progress") || classes.contains("approval")) {
        continue;
      }
      if (segment === "idel") records.push(searchRecord("idel-reply", text, tab, node, i));
    }
  }
  return records;
}

function searchRecord(source, text, tab, node, index) {
  return {
    source,
    title: searchSourceLabel(source),
    detail: `${tab.title} · line ${index + 1}`,
    text,
    tabId: tab.id,
    node,
  };
}

function searchableLineText(node) {
  const body = Array.from(node.children ?? []).find((child) => child.classList?.contains("line-body"));
  return String(body?.innerText || body?.textContent || node.innerText || node.textContent || "");
}

function isAskCommandText(command) {
  if (!command) return false;
  try {
    return parseIdelLine(command).command === "ask.ai";
  } catch {
    return String(command).trim().startsWith("ask.ai");
  }
}

function batchCommandFromLineText(text) {
  return String(text ?? "").match(/^(?:nested\s+)?batch\s+\d+\/\d+>\s+(.+)$/i)?.[1]?.trim() ?? "";
}

function searchSourceLabel(source) {
  switch (source) {
    case "ai-prompt":
      return "AI prompt";
    case "ai-answer":
      return "AI answer";
    case "idel-command":
      return "IDEL command";
    case "idel-reply":
      return "IDEL reply";
    default:
      return "Search result";
  }
}

function renderSearchResult(result) {
  const item = document.createElement("article");
  item.className = `search-result search-result-${result.source}`;

  const head = document.createElement("div");
  head.className = "search-result-head";
  const title = document.createElement("span");
  title.textContent = result.title;
  const detail = document.createElement("small");
  detail.textContent = result.detail;
  head.append(title, detail);

  const snippet = document.createElement("button");
  snippet.type = "button";
  snippet.className = "search-result-snippet";
  snippet.disabled = !result.node;
  for (const { text, hit } of result.pieces) {
    if (!hit) {
      snippet.append(text);
      continue;
    }
    const mark = document.createElement("mark");
    mark.textContent = text;
    snippet.append(mark);
  }
  snippet.addEventListener("click", () => {
    if (result.node) goToSearchResult(result);
  });

  const actions = document.createElement("div");
  actions.className = "search-result-actions";
  if (result.node) {
    const go = document.createElement("button");
    go.type = "button";
    go.className = "editor-btn";
    go.textContent = "Go";
    go.addEventListener("click", () => goToSearchResult(result));
    actions.appendChild(go);
  }
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "editor-btn";
  copy.textContent = "Copy";
  copy.addEventListener("click", () => void copyLineText(result.text, copy));
  actions.appendChild(copy);

  item.append(head, snippet, actions);
  return item;
}

function goToSearchResult(result) {
  if (!result?.node || !result.node.isConnected) return;
  closeAdvancedSearch({ focus: false });
  switchTab(result.tabId);
  window.setTimeout(() => {
    result.node.scrollIntoView({ block: "center", behavior: "smooth" });
    focusSearchLine(result.node);
  }, 40);
}

function focusSearchLine(node) {
  if (searchFocusedLine) searchFocusedLine.classList.remove("search-focus");
  window.clearTimeout(searchFocusTimer);
  searchFocusedLine = node;
  node.classList.add("search-focus");
  searchFocusTimer = window.setTimeout(() => {
    node.classList.remove("search-focus");
    if (searchFocusedLine === node) searchFocusedLine = null;
  }, 1800);
}
