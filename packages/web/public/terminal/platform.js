// The operating system the server runs on.

import { renderDictionary } from "./dictionary.js";
import { $, dictionaryDialog } from "./dom.js";
import { renderKnowledgeBase } from "./knowledge.js";
import { shared } from "./state.js";

const dictionaryPlatform = $("dictionary-platform");
const knowledgePlatform = $("knowledge-platform");

export function setServerPlatform(platformName) {
  const next = String(platformName ?? "").toLowerCase();
  shared.serverPlatform = next;
  shared.serverAdapter = next === "win32" ? "powershell" : "posix";
  const label = serverPlatformLabel();
  if (dictionaryPlatform) dictionaryPlatform.textContent = label;
  if (knowledgePlatform) knowledgePlatform.textContent = label;
  renderKnowledgeBase();
  if (dictionaryDialog?.open) renderDictionary();
}

export function serverPlatformLabel() {
  switch (shared.serverPlatform) {
    case "win32":
      return "Windows / PowerShell";
    case "darwin":
      return "macOS / POSIX shell";
    case "linux":
      return "Linux / POSIX shell";
    case "":
      return "detected OS";
    default:
      return `${shared.serverPlatform} / POSIX shell`;
  }
}

export function serverPlatformKind() {
  if (shared.serverPlatform === "win32") return "windows";
  if (shared.serverPlatform === "darwin") return "macos";
  return "linux";
}
