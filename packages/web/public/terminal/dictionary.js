// The searchable command dictionary.

import { apiFetch } from "./api.js";
import { quoteDictionaryValue, tokenizeIdel } from "../text/command-line.js";
import { $, dictionaryDialog, input } from "./dom.js";
import { focusActiveInput } from "./input.js";
import { shared } from "./state.js";
import { activeTerminalTab, switchTab } from "./tabs.js";

const dictionaryOpen = $("dictionary-open");
const dictionaryClose = $("dictionary-close");
const dictionarySearch = $("dictionary-search");
const dictionaryResults = $("dictionary-results");
const dictionaryEmpty = $("dictionary-empty");
const dictionaryCount = $("dictionary-count");
let dictionaryLoading = false;

export function initDictionary() {
  dictionaryOpen?.addEventListener("click", () => void openDictionary());
  dictionaryClose?.addEventListener("click", closeDictionary);
  dictionaryDialog?.addEventListener("click", (e) => {
    if (e.target === dictionaryDialog) closeDictionary();
  });
  dictionarySearch?.addEventListener("input", renderDictionary);
  dictionarySearch?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDictionary();
  });
}

export async function openDictionary() {
  if (!dictionaryDialog) return;
  if (typeof dictionaryDialog.showModal === "function") dictionaryDialog.showModal();
  else dictionaryDialog.setAttribute("open", "");
  await loadDictionary();
  renderDictionary();
  dictionarySearch?.focus();
  dictionarySearch?.select();
}

function closeDictionary() {
  if (!dictionaryDialog) return;
  if (typeof dictionaryDialog.close === "function" && dictionaryDialog.open) dictionaryDialog.close();
  else dictionaryDialog.removeAttribute("open");
  focusActiveInput();
}

export async function loadDictionary(force = false) {
  if (!force && (shared.dictionaryLoaded || dictionaryLoading)) return;
  dictionaryLoading = true;
  dictionaryCount.textContent = "Loading...";
  try {
    const res = await apiFetch("/api/registry");
    shared.dictionaryEntries = res.ok ? await res.json() : [];
    shared.dictionaryEntries.sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
    shared.registryCommandCount = shared.dictionaryEntries.length;
    shared.dictionaryLoaded = true;
  } catch {
    shared.dictionaryEntries = [];
    shared.registryCommandCount = 0;
  } finally {
    dictionaryLoading = false;
  }
}

export function renderDictionary() {
  if (!dictionaryResults || !dictionaryEmpty || !dictionaryCount) return;
  const query = String(dictionarySearch?.value ?? "").trim();
  const tokens = dictionaryQueryTokens(query);
  const matches = shared.dictionaryEntries
    .map((entry) => ({ entry, score: dictionaryScore(entry, query, tokens) }))
    .filter((match) => match.score >= 0)
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    .slice(0, 80);

  dictionaryResults.innerHTML = "";
  for (const { entry } of matches) {
    dictionaryResults.appendChild(dictionaryEntryNode(entry, query));
  }
  dictionaryEmpty.hidden = matches.length > 0;
  dictionaryCount.textContent = shared.dictionaryLoaded
    ? `${matches.length} of ${shared.dictionaryEntries.length}`
    : "Loading...";
}

function dictionaryQueryTokens(query) {
  return tokenizeIdel(query.toLowerCase()).filter(Boolean);
}

function dictionaryScore(entry, query, tokens) {
  if (!query) return 1;
  const normalizedQuery = query.toLowerCase();
  const first = tokens[0] ?? "";
  const haystack = dictionaryHaystack(entry);
  let score = 0;

  if (entry.id.toLowerCase() === normalizedQuery) score += 140;
  if (entry.id.toLowerCase().includes(normalizedQuery)) score += 80;
  if (dictionaryAliases(entry).some((alias) => alias.includes(normalizedQuery))) score += 70;

  for (const adapter of entry.adapters ?? []) {
    const command = String(adapter.command ?? "").toLowerCase();
    if (command === first) score += 120;
    else if (command.includes(first) && first) score += 45;
    if (String(adapter.pattern ?? "").toLowerCase().includes(normalizedQuery)) score += 30;
  }

  for (const token of tokens) {
    if (haystack.includes(token)) score += 12;
  }
  return score > 0 ? score : -1;
}

export function dictionaryHaystack(entry) {
  const parts = [
    entry.id,
    ...dictionaryAliases(entry),
    entry.summary,
    entry.category,
    entry.risk,
    ...(entry.examples ?? []),
  ];
  for (const param of entry.params ?? []) {
    parts.push(param.name, param.type, param.description ?? "");
  }
  for (const adapter of entry.adapters ?? []) {
    parts.push(adapter.name, adapter.command, adapter.pattern, adapter.semanticNotes ?? "");
  }
  return parts.join(" ").toLowerCase();
}

function dictionaryAliases(entry) {
  const aliases = [];
  if (entry.id.includes("folder")) aliases.push(entry.id.replaceAll("folder", "directory"));
  if (entry.id.includes("directory")) aliases.push(entry.id.replaceAll("directory", "folder"));
  return aliases;
}

function dictionaryEntryNode(entry, query) {
  const card = document.createElement("article");
  card.className = "dictionary-item";

  const head = document.createElement("div");
  head.className = "dictionary-item-head";
  const title = document.createElement("div");
  title.className = "dictionary-title";
  const id = document.createElement("code");
  id.textContent = entry.id;
  const risk = document.createElement("span");
  risk.className = `dictionary-risk risk-${entry.risk}`;
  risk.textContent = entry.risk;
  const category = document.createElement("span");
  category.className = "dictionary-category";
  category.textContent = entry.category;
  title.append(id, risk, category);

  const insert = document.createElement("button");
  insert.type = "button";
  insert.className = "editor-btn dictionary-insert";
  insert.textContent = "Insert";
  insert.title = "Insert first example into the terminal";
  insert.addEventListener("click", () => {
    switchTab(activeTerminalTab().id);
    input.value = dictionaryInsertLine(entry);
    closeDictionary();
    input.focus();
  });
  head.append(title, insert);

  const summary = document.createElement("p");
  summary.className = "dictionary-summary";
  summary.textContent = entry.summary;

  card.append(head, summary);

  const conversion = nativeQueryToIdel(entry, query);
  if (conversion) {
    const converted = document.createElement("div");
    converted.className = "dictionary-conversion";
    converted.append("Native search maps to ");
    const code = document.createElement("code");
    code.textContent = conversion;
    converted.appendChild(code);
    card.appendChild(converted);
  }

  const mappings = document.createElement("div");
  mappings.className = "dictionary-mappings";
  if (entry.adapters?.length) {
    const adapters = dictionaryAdaptersForDisplay(entry.adapters);
    for (const adapter of adapters) mappings.appendChild(dictionaryMappingNode(adapter, adapters));
  } else {
    const internal = document.createElement("div");
    internal.className = "dictionary-mapping muted";
    internal.textContent = "Runtime/internal command. No direct OS argv mapping.";
    mappings.appendChild(internal);
  }
  card.appendChild(mappings);

  if (entry.params?.length) card.appendChild(dictionaryParamsNode(entry.params));
  if (entry.examples?.length) card.appendChild(dictionaryExamplesNode(entry.examples));

  const aliases = dictionaryAliases(entry);
  if (aliases.length) {
    const alias = document.createElement("div");
    alias.className = "dictionary-aliases";
    alias.textContent = `Search-only aliases: ${aliases.join(", ")}`;
    card.appendChild(alias);
  }

  return card;
}

function dictionaryAdaptersForDisplay(adapters = []) {
  return [...adapters].sort((a, b) => adapterDisplayPriority(a, adapters) - adapterDisplayPriority(b, adapters));
}

function adapterDisplayPriority(adapter, adapters) {
  if (adapter.name === shared.serverAdapter) return 0;
  if (adapter.name === "node" && !adapters.some((item) => item.name === shared.serverAdapter)) return 0;
  if (adapter.name === "node") return 1;
  return 2;
}

function dictionaryMappingNode(adapter, adapters = []) {
  const row = document.createElement("div");
  row.className = "dictionary-mapping";
  if (adapterIsCurrent(adapter, adapters)) row.classList.add("dictionary-mapping-current");
  else row.classList.add("dictionary-mapping-other");
  const label = document.createElement("span");
  label.className = "dictionary-map-label";
  label.textContent = adapterIsCurrent(adapter, adapters)
    ? `${adapterLabel(adapter.name)} · this OS`
    : adapterLabel(adapter.name);
  const code = document.createElement("code");
  code.textContent = adapter.pattern || adapter.command;
  row.append(label, code);
  if (adapter.semanticNotes) {
    const note = document.createElement("small");
    note.textContent = adapter.semanticNotes;
    row.appendChild(note);
  }
  return row;
}

function adapterIsCurrent(adapter, adapters = []) {
  if (adapter.name === shared.serverAdapter) return true;
  return adapter.name === "node" && !adapters.some((item) => item.name === shared.serverAdapter);
}

function dictionaryParamsNode(params) {
  const wrap = document.createElement("div");
  wrap.className = "dictionary-params";
  for (const param of params) {
    const chip = document.createElement("span");
    chip.className = "dictionary-param";
    chip.title = param.description ?? "";
    chip.textContent = `${param.name}:${param.type}${param.required ? "*" : ""}`;
    wrap.appendChild(chip);
  }
  return wrap;
}

function dictionaryExamplesNode(examples) {
  const wrap = document.createElement("div");
  wrap.className = "dictionary-examples";
  for (const example of examples.slice(0, 3)) {
    const code = document.createElement("code");
    code.textContent = example;
    wrap.appendChild(code);
  }
  return wrap;
}

function adapterLabel(name) {
  switch (name) {
    case "posix":
      return "POSIX shell";
    case "powershell":
      return "PowerShell";
    case "node":
      return "IDEL runtime";
    default:
      return String(name);
  }
}

export function dictionaryInsertLine(entry) {
  return entry.examples?.[0] ?? `${entry.id} `;
}

function nativeQueryToIdel(entry, query) {
  const tokens = tokenizeIdel(String(query ?? "").trim());
  if (!tokens.length) return "";
  const nativeCommand = tokens[0].toLowerCase();
  for (const adapter of dictionaryAdaptersForDisplay(entry.adapters ?? [])) {
    if (String(adapter.command ?? "").toLowerCase() !== nativeCommand) continue;
    const params = paramsFromNativeArgs(adapter, tokens.slice(1));
    const rendered = Object.entries(params).map(([key, value]) => `${key}=${quoteDictionaryValue(value)}`);
    return [entry.id, ...rendered].join(" ");
  }
  return "";
}

function paramsFromNativeArgs(adapter, argv) {
  const remaining = [...argv];
  const params = {};
  for (const arg of adapter.args ?? []) {
    switch (arg.kind) {
      case "flag": {
        const index = remaining.indexOf(arg.flag);
        if (index !== -1) {
          params[arg.when] = true;
          remaining.splice(index, 1);
        }
        break;
      }
      case "option": {
        const index = remaining.indexOf(arg.flag);
        if (index !== -1 && index + 1 < remaining.length) {
          params[arg.param] = remaining[index + 1];
          remaining.splice(index, 2);
        }
        break;
      }
      case "literal": {
        const index = remaining.indexOf(arg.value);
        if (index !== -1) remaining.splice(index, 1);
        break;
      }
      case "value": {
        if (params[arg.param] !== undefined || !remaining.length) break;
        const index = remaining.findIndex((value) => value !== "");
        if (index !== -1) {
          params[arg.param] = remaining[index];
          remaining.splice(index, 1);
        }
        break;
      }
    }
  }
  return params;
}

export function invalidateDictionary() {
  shared.dictionaryEntries = [];
  shared.dictionaryLoaded = false;
  if (!dictionaryDialog?.open) return;
  void loadDictionary().then(renderDictionary);
}
