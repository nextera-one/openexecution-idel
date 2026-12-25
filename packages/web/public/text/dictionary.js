// Searching the command dictionary. Nothing here touches the page.

import { quoteDictionaryValue, tokenizeIdel } from "./command-line.js";

const ADAPTER_LABELS = { posix: "POSIX shell", powershell: "PowerShell", node: "IDEL runtime" };

/** The commands of a server by category, then by name. */
export function sortRegistry(entries) {
  return entries.toSorted((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
}

/** The best entries for a query, each with what a dictionary card shows. */
export function searchDictionary(entries, query, serverAdapter, limit = 80) {
  const wanted = query.trim().toLowerCase();
  const words = tokenizeIdel(wanted).filter(Boolean);
  return entries
    .map((entry) => ({ entry, score: score(entry, wanted, words) }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    .slice(0, limit)
    .map(({ entry }) => ({
      ...entry,
      conversion: nativeToIdel(entry, query.trim(), serverAdapter),
      mappings: mappings(entry, serverAdapter),
      aliases: aliases(entry),
    }));
}

/** Everything about an entry that a search may match. */
export function dictionaryHaystack(entry) {
  return [
    entry.id, ...aliases(entry), entry.summary, entry.category, entry.risk, ...(entry.examples ?? []),
    ...(entry.params ?? []).flatMap((param) => [param.name, param.type, param.description ?? ""]),
    ...(entry.adapters ?? []).flatMap((adapter) => [adapter.name, adapter.command, adapter.pattern, adapter.semanticNotes ?? ""]),
  ].join(" ").toLowerCase();
}

/** What "Insert" types. */
export function dictionaryInsertLine(entry) {
  return entry.examples?.[0] ?? `${entry.id} `;
}

/** The best palette items { title, kind, detail, keywords } for a query. */
export function rankItems(items, query, limit = 60) {
  const wanted = query.trim().toLowerCase();
  const words = wanted.split(/\s+/).filter(Boolean);
  const rank = (item) => {
    if (!wanted) return 1;
    const title = item.title.toLowerCase();
    if (title === wanted) return 1000;
    if (title.startsWith(wanted)) return 800;
    const all = `${title} ${item.kind} ${item.detail} ${item.keywords ?? ""}`.toLowerCase();
    if (all.includes(wanted)) return 400;
    if (!words.every((word) => all.includes(word))) return 0;
    return words.reduce((sum, word) => sum + (title.includes(word) ? 80 : 30), 0);
  };
  return items
    .map((item) => ({ item, score: rank(item) }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .slice(0, limit)
    .map(({ item }) => item);
}

function score(entry, wanted, words) {
  if (!wanted) return 1;
  const id = entry.id.toLowerCase();
  let points = id === wanted ? 140 : 0;
  if (id.includes(wanted)) points += 80;
  if (aliases(entry).some((alias) => alias.includes(wanted))) points += 70;
  for (const adapter of entry.adapters ?? []) {
    const command = String(adapter.command ?? "").toLowerCase();
    if (command === words[0]) points += 120;
    else if (words[0] && command.includes(words[0])) points += 45;
    if (String(adapter.pattern ?? "").toLowerCase().includes(wanted)) points += 30;
  }
  const haystack = dictionaryHaystack(entry);
  return points + 12 * words.filter((word) => haystack.includes(word)).length;
}

function aliases(entry) {
  if (entry.id.includes("folder")) return [entry.id.replaceAll("folder", "directory")];
  return entry.id.includes("directory") ? [entry.id.replaceAll("directory", "folder")] : [];
}

/** The commands an entry stands for, this server's own first. */
function mappings(entry, serverAdapter) {
  const adapters = entry.adapters ?? [];
  const own = adapters.some((adapter) => adapter.name === serverAdapter) ? serverAdapter : "node";
  const order = (adapter) => (adapter.name === own ? 0 : adapter.name === "node" ? 1 : 2);
  return adapters.toSorted((a, b) => order(a) - order(b)).map((adapter) => ({
    adapter,
    current: adapter.name === own,
    label: (ADAPTER_LABELS[adapter.name] ?? adapter.name) + (adapter.name === own ? " · this OS" : ""),
    command: adapter.pattern || adapter.command,
    note: adapter.semanticNotes ?? "",
  }));
}

/** `mkdir abc` as `create.folder name=abc`, if this entry stands for mkdir. */
function nativeToIdel(entry, query, serverAdapter) {
  const [program = "", ...rest] = tokenizeIdel(query);
  if (!program) return "";
  const match = mappings(entry, serverAdapter).find(({ adapter }) => String(adapter.command ?? "").toLowerCase() === program.toLowerCase());
  if (!match) return "";
  const params = Object.entries(paramsFrom(match.adapter, rest)).map(([key, value]) => `${key}=${quoteDictionaryValue(value)}`);
  return [entry.id, ...params].join(" ");
}

function paramsFrom(adapter, words) {
  const rest = [...words];
  const params = {};
  for (const arg of adapter.args ?? []) {
    if (arg.kind === "value") {
      const index = params[arg.param] === undefined ? rest.findIndex((word) => word !== "") : -1;
      if (index !== -1) [params[arg.param]] = rest.splice(index, 1);
      continue;
    }
    const index = rest.indexOf(arg.kind === "literal" ? arg.value : arg.flag);
    if (index === -1) continue;
    if (arg.kind === "option") {
      if (index + 1 < rest.length) params[arg.param] = rest.splice(index, 2)[1];
      continue;
    }
    if (arg.kind === "flag") params[arg.when] = true;
    rest.splice(index, 1);
  }
  return params;
}
