// Copying, and checking multi-line text before it is pasted into a shell.

import { $, pasteConfirmDialog, pasteConfirmRun } from "./dom.js";
import { focusActiveInput } from "./input.js";
import { pasteIntoNative } from "./native-terminal.js";
import { line } from "./output.js";
import { tabs } from "./tabs.js";
import { needsPasteCheck, pastePreview } from "../text/paste.js";

const pasteConfirmPreview = $("paste-confirm-preview");
let pendingNativePaste = null;

export function clipboardPasteBlocked() {
  return document.body.classList.contains("paste-blocked");
}

export function clipboardCopyBlocked() {
  return document.body.classList.contains("copy-blocked");
}

export function isTerminalCopyTarget(target) {
  const node = target instanceof Element ? target : target?.parentElement;
  if (!node) return false;
  return Boolean(node.closest(".term-output, .native-xterm, .workspace-tabs, .line-actions"));
}

export function showClipboardBlocked(kind) {
  line(`${kind} is blocked by Preferences.`, "muted");
}

export function queueNativePaste(tab, text) {
  if (!text) return;
  if (clipboardPasteBlocked()) {
    showClipboardBlocked("Paste");
    return;
  }
  if (needsPasteCheck(text)) {
    openPasteConfirmDialog(tab, text);
    return;
  }
  pasteIntoNative(tab, text);
}

export function openPasteConfirmDialog(tab, text) {
  if (!tab?.id) return;
  pendingNativePaste = { tabId: tab.id, text: String(text ?? "") };
  if (pasteConfirmPreview) pasteConfirmPreview.textContent = pastePreview(pendingNativePaste.text);
  if (!pasteConfirmDialog) {
    if (confirm("Paste this text into the native shell?")) confirmNativePaste();
    return;
  }
  if (typeof pasteConfirmDialog.showModal === "function") pasteConfirmDialog.showModal();
  else pasteConfirmDialog.setAttribute("open", "");
  pasteConfirmRun?.focus();
}

export function closePasteConfirmDialog() {
  pendingNativePaste = null;
  if (!pasteConfirmDialog) return;
  if (typeof pasteConfirmDialog.close === "function" && pasteConfirmDialog.open) pasteConfirmDialog.close();
  else pasteConfirmDialog.removeAttribute("open");
  focusActiveInput();
}

export function confirmNativePaste() {
  const pending = pendingNativePaste;
  pendingNativePaste = null;
  if (pasteConfirmDialog?.open) {
    if (typeof pasteConfirmDialog.close === "function") pasteConfirmDialog.close();
    else pasteConfirmDialog.removeAttribute("open");
  }
  const tab = tabs.find((item) => item.id === pending?.tabId);
  if (tab?.type === "native" && pending?.text) pasteIntoNative(tab, pending.text);
  focusActiveInput();
}

export async function copyLineText(text, button) {
  if (clipboardCopyBlocked()) {
    flashButton(button, "Blocked");
    showClipboardBlocked("Copy");
    return;
  }
  try {
    await writeClipboardText(text);
    flashButton(button, "Copied");
  } catch {
    flashButton(button, "Failed");
  }
}

export async function writeClipboardText(text) {
  if (clipboardCopyBlocked()) throw new Error("copy blocked");
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("copy failed");
}

export function flashButton(button, label) {
  if (!button) return;
  const previous = button.textContent;
  button.textContent = label;
  window.setTimeout(() => {
    button.textContent = previous;
  }, 1100);
}
