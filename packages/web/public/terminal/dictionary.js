// The searchable command dictionary.

import { apiFetch } from "./api.js";
import { dictionaryInsertLine, searchDictionary } from "../text/dictionary.js";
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
  const matches = searchDictionary(shared.dictionaryEntries, dictionarySearch?.value ?? "", shared.serverAdapter);

  dictionaryResults.innerHTML = "";
  for (const entry of matches) dictionaryResults.appendChild(dictionaryEntryNode(entry));
  dictionaryEmpty.hidden = matches.length > 0;
  dictionaryCount.textContent = shared.dictionaryLoaded
    ? `${matches.length} of ${shared.dictionaryEntries.length}`
    : "Loading...";
}

function dictionaryEntryNode(entry) {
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

  if (entry.conversion) {
    const converted = document.createElement("div");
    converted.className = "dictionary-conversion";
    converted.append("Native search maps to ");
    const code = document.createElement("code");
    code.textContent = entry.conversion;
    converted.appendChild(code);
    card.appendChild(converted);
  }

  const mappings = document.createElement("div");
  mappings.className = "dictionary-mappings";
  if (entry.mappings.length) {
    for (const mapping of entry.mappings) mappings.appendChild(dictionaryMappingNode(mapping));
  } else {
    const internal = document.createElement("div");
    internal.className = "dictionary-mapping muted";
    internal.textContent = "Runtime/internal command. No direct OS argv mapping.";
    mappings.appendChild(internal);
  }
  card.appendChild(mappings);

  if (entry.params?.length) card.appendChild(dictionaryParamsNode(entry.params));
  if (entry.examples?.length) card.appendChild(dictionaryExamplesNode(entry.examples));

  if (entry.aliases.length) {
    const alias = document.createElement("div");
    alias.className = "dictionary-aliases";
    alias.textContent = `Search-only aliases: ${entry.aliases.join(", ")}`;
    card.appendChild(alias);
  }

  return card;
}

function dictionaryMappingNode(mapping) {
  const row = document.createElement("div");
  row.className = `dictionary-mapping ${mapping.current ? "dictionary-mapping-current" : "dictionary-mapping-other"}`;
  const label = document.createElement("span");
  label.className = "dictionary-map-label";
  label.textContent = mapping.label;
  const code = document.createElement("code");
  code.textContent = mapping.command;
  row.append(label, code);
  if (mapping.note) {
    const note = document.createElement("small");
    note.textContent = mapping.note;
    row.appendChild(note);
  }
  return row;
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

export function invalidateDictionary() {
  shared.dictionaryEntries = [];
  shared.dictionaryLoaded = false;
  if (!dictionaryDialog?.open) return;
  void loadDictionary().then(renderDictionary);
}
