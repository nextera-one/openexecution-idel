// Exporting the terminal as an image, with secrets hidden.

import { clipboardCopyBlocked, flashButton, showClipboardBlocked } from "./clipboard.js";
import { $ } from "./dom.js";
import { redactSecrets } from "../text/redact.js";
import { nativeTerminalBufferText } from "./native-terminal.js";
import { activeOutput, tabForOutput } from "./tabs.js";
import { copyImage, downloadImage, drawTextImage, linesOfTerminal } from "./text-image.js";

const screenshotDialog = $("screenshot-dialog");
const screenshotClose = $("screenshot-close");
const screenshotRedact = $("screenshot-redact");
const screenshotRedactText = $("screenshot-redact-text");
const screenshotCopy = $("screenshot-copy");
const screenshotDownload = $("screenshot-download");
const screenshotScopeButtons = Array.from(document.querySelectorAll("[data-screenshot-scope]"));
let screenshotScope = "visible";
let screenshotSource = null;

export function initScreenshotActions() {
  for (const btn of screenshotScopeButtons) {
    btn.addEventListener("click", () => setScreenshotScope(btn.dataset.screenshotScope));
  }
  screenshotClose?.addEventListener("click", closeScreenshotDialog);
  screenshotDialog?.addEventListener("click", (e) => {
    if (e.target === screenshotDialog) closeScreenshotDialog();
  });
  screenshotCopy?.addEventListener("click", () => void exportScreenshot("copy"));
  screenshotDownload?.addEventListener("click", () => void exportScreenshot("download"));
  setScreenshotScope("visible");
}

function setScreenshotScope(scope) {
  screenshotScope = scope === "full" ? "full" : "visible";
  for (const btn of screenshotScopeButtons) {
    const active = btn.dataset.screenshotScope === screenshotScope;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
}

export function openScreenshotDialog(sourceOutput = activeOutput()) {
  screenshotSource = sourceOutput || activeOutput();
  setScreenshotScope(screenshotScope);
  if (!screenshotDialog) return;
  if (typeof screenshotDialog.showModal === "function") screenshotDialog.showModal();
  else screenshotDialog.setAttribute("open", "");
}

function closeScreenshotDialog() {
  if (!screenshotDialog) return;
  if (typeof screenshotDialog.close === "function" && screenshotDialog.open) screenshotDialog.close();
  else screenshotDialog.removeAttribute("open");
}

async function exportScreenshot(action) {
  const output = screenshotSource || activeOutput();
  const text = screenshotText(output, screenshotScope);
  if (!text.trim()) {
    flashButton(action === "copy" ? screenshotCopy : screenshotDownload, "Empty");
    return;
  }
  const redacted = screenshotRedact?.checked ? redactSecrets(text, screenshotRedactText?.value) : text;
  const canvas = drawTextImage(output, redacted, screenshotScope);
  if (action === "copy") {
    if (clipboardCopyBlocked()) {
      flashButton(screenshotCopy, "Blocked");
      showClipboardBlocked("Copy");
      return;
    }
    try {
      await copyImage(canvas);
      flashButton(screenshotCopy, "Copied");
      return;
    } catch {
      downloadImage(canvas, screenshotScope);
      flashButton(screenshotCopy, "Saved");
      return;
    }
  }
  downloadImage(canvas, screenshotScope);
  flashButton(screenshotDownload, "Saved");
}

function screenshotText(output, scope) {
  const tab = tabForOutput(output);
  if (tab?.type === "native" && tab.native?.terminal) return nativeTerminalBufferText(tab, scope);
  return linesOfTerminal(output, scope);
}
