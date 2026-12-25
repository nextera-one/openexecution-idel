// Search across terminals and AI answers.

import { formatAskTurnTime } from "./ask-context.js";
import { copyLineText } from "./clipboard.js";
import { parseIdelLine } from "../text/command-line.js";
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
const SEARCH_RESULT_LIMIT = 200;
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
  const query = searchInput?.value ?? "";
  const matcher = createSearchMatcher(query);
  if (searchCount) searchCount.textContent = "0 results";

  if (!query.trim()) {
    searchResults = [];
    setSearchEmpty("Type to search.");
    return;
  }
  if (matcher.error) {
    searchResults = [];
    setSearchEmpty(matcher.error);
    return;
  }

  const records = collectSearchRecords();
  const matches = [];
  let total = 0;
  for (const record of records) {
    const match = matcher.find(record.text);
    if (!match) continue;
    total += 1;
    if (matches.length < SEARCH_RESULT_LIMIT) matches.push({ ...record, match });
  }
  searchResults = matches;
  if (searchCount) {
    searchCount.textContent = `${total}${total > SEARCH_RESULT_LIMIT ? "+" : ""} result${total === 1 ? "" : "s"}`;
  }
  if (!matches.length) {
    setSearchEmpty("No matches.");
    return;
  }
  if (searchEmpty) searchEmpty.hidden = true;
  for (const result of matches) searchResultsEl.appendChild(renderSearchResult(result, matcher));
}

function setSearchEmpty(text) {
  if (!searchEmpty) return;
  searchEmpty.textContent = text;
  searchEmpty.hidden = false;
}

function createSearchMatcher(query) {
  const raw = String(query ?? "");
  if (searchUseRegex) {
    try {
      const flags = searchCaseSensitive ? "m" : "im";
      new RegExp(raw, flags);
      return {
        regex: true,
        find(text) {
          const re = new RegExp(raw, flags);
          const match = re.exec(String(text ?? ""));
          if (!match) return null;
          return { index: match.index, length: Math.max(1, match[0].length) };
        },
        globalRegex() {
          return new RegExp(raw, `${flags}g`);
        },
      };
    } catch (err) {
      return { error: `Invalid regex: ${err?.message ?? "could not parse pattern"}` };
    }
  }

  const needle = searchCaseSensitive ? raw : raw.toLowerCase();
  return {
    regex: false,
    needle,
    find(text) {
      const haystack = searchCaseSensitive ? String(text ?? "") : String(text ?? "").toLowerCase();
      const index = haystack.indexOf(needle);
      return index >= 0 ? { index, length: needle.length } : null;
    },
  };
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

function renderSearchResult(result, matcher) {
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
  appendHighlightedSearchText(snippet, searchSnippet(result.text, result.match), matcher);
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

function searchSnippet(text, match) {
  const value = String(text ?? "");
  const index = Math.max(0, match?.index ?? 0);
  const length = Math.max(1, match?.length ?? 1);
  const start = Math.max(0, index - 90);
  const end = Math.min(value.length, index + length + 140);
  const prefix = start > 0 ? "... " : "";
  const suffix = end < value.length ? " ..." : "";
  return `${prefix}${value.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}

function appendHighlightedSearchText(parent, text, matcher) {
  const value = String(text ?? "");
  if (!value) return;
  if (matcher.regex) {
    const re = matcher.globalRegex();
    let last = 0;
    let match;
    while ((match = re.exec(value))) {
      const length = Math.max(1, match[0].length);
      if (match.index > last) parent.appendChild(document.createTextNode(value.slice(last, match.index)));
      const mark = document.createElement("mark");
      mark.textContent = value.slice(match.index, match.index + length);
      parent.appendChild(mark);
      last = match.index + length;
      if (match[0].length === 0) re.lastIndex += 1;
    }
    if (last < value.length) parent.appendChild(document.createTextNode(value.slice(last)));
    return;
  }

  const needle = matcher.needle;
  if (!needle) {
    parent.appendChild(document.createTextNode(value));
    return;
  }
  const haystack = searchCaseSensitive ? value : value.toLowerCase();
  let index = 0;
  for (;;) {
    const found = haystack.indexOf(needle, index);
    if (found < 0) break;
    if (found > index) parent.appendChild(document.createTextNode(value.slice(index, found)));
    const mark = document.createElement("mark");
    mark.textContent = value.slice(found, found + needle.length);
    parent.appendChild(mark);
    index = found + needle.length;
  }
  if (index < value.length) parent.appendChild(document.createTextNode(value.slice(index)));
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
