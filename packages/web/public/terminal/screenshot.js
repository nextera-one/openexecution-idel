// Exporting the terminal as an image, with secrets hidden.

import { clipboardCopyBlocked, flashButton, showClipboardBlocked } from "./clipboard.js";
import { $ } from "./dom.js";
import { escapeRegExp } from "../text/markdown.js";
import { nativeTerminalBufferText } from "./native-terminal.js";
import { activeOutput, tabForOutput } from "./tabs.js";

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
  const redacted = screenshotRedact?.checked ? redactScreenshotText(text) : text;
  const canvas = renderTextScreenshot(output, redacted, screenshotScope);
  if (action === "copy") {
    if (clipboardCopyBlocked()) {
      flashButton(screenshotCopy, "Blocked");
      showClipboardBlocked("Copy");
      return;
    }
    try {
      await copyCanvasPng(canvas);
      flashButton(screenshotCopy, "Copied");
      return;
    } catch {
      downloadCanvasPng(canvas);
      flashButton(screenshotCopy, "Saved");
      return;
    }
  }
  downloadCanvasPng(canvas);
  flashButton(screenshotDownload, "Saved");
}

function screenshotText(output, scope) {
  const tab = tabForOutput(output);
  if (tab?.type === "native" && tab.native?.terminal) return nativeTerminalBufferText(tab, scope);
  const lineEls = terminalLineElements(output, scope);
  return lineEls.map(textFromTerminalLine).filter(Boolean).join("\n");
}

function terminalLineElements(output, scope) {
  const children = Array.from(output?.children ?? []).filter((node) => node.classList?.contains("line"));
  if (scope !== "visible") return children;
  const viewport = output.getBoundingClientRect();
  return children.filter((node) => {
    const rect = node.getBoundingClientRect();
    return rect.bottom >= viewport.top && rect.top <= viewport.bottom;
  });
}

function textFromTerminalLine(node) {
  const directBody = node.querySelector(":scope > .line-body");
  if (directBody) return directBody.textContent.trimEnd();
  const childLines = Array.from(node.children).filter((child) => child.classList?.contains("line"));
  if (childLines.length) return childLines.map(textFromTerminalLine).filter(Boolean).join("\n");
  const clone = node.cloneNode(true);
  for (const action of clone.querySelectorAll(".line-actions")) action.remove();
  return clone.textContent.trimEnd();
}

function redactScreenshotText(text) {
  let next = text
    .replace(/-----BEGIN [^-]+ PRIVATE KEY-----[\s\S]*?-----END [^-]+ PRIVATE KEY-----/g, "[hidden private key]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/g, "$1[hidden]")
    .replace(/\b(sk-[A-Za-z0-9_-]{16,})\b/g, "[hidden token]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{16,})\b/g, "[hidden token]")
    .replace(/\b([A-Z0-9_]*(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|PASS)[A-Z0-9_]*)\s*=\s*([^\s"'`]+)/gi, "$1=[hidden]")
    .replace(/\b([A-Z0-9_]*(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|PASS)[A-Z0-9_]*)\s*=\s*["'`]([^"'`]+)["'`]/gi, "$1=\"[hidden]\"");
  for (const term of customRedactionTerms()) {
    next = next.replace(new RegExp(escapeRegExp(term), "g"), "[hidden]");
  }
  return next;
}

function customRedactionTerms() {
  return String(screenshotRedactText?.value ?? "")
    .split(/[\n,]/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function renderTextScreenshot(output, text, scope) {
  const outputStyle = getComputedStyle(output);
  const bodyStyle = getComputedStyle(document.body);
  const fontSize = Number.parseFloat(outputStyle.fontSize) || 14;
  const lineHeight = Number.parseFloat(outputStyle.lineHeight) || fontSize * 1.55;
  const padding = 18;
  const width = Math.max(340, Math.min(output.clientWidth || 900, 1400));
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const font = `${fontSize}px ${outputStyle.fontFamily || "monospace"}`;
  ctx.font = font;
  const wrapped = wrapScreenshotText(ctx, text, width - padding * 2);
  const maxRows = Math.max(1, Math.floor((24000 - padding * 2) / lineHeight));
  const rows = wrapped.length > maxRows
    ? wrapped.slice(0, maxRows - 1).concat(`[${scope} screenshot truncated]`)
    : wrapped;
  const height = Math.ceil(padding * 2 + rows.length * lineHeight);
  const ratio = height > 14000 ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.ceil(width * ratio);
  canvas.height = Math.ceil(height * ratio);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.scale(ratio, ratio);
  ctx.fillStyle = outputStyle.backgroundColor && outputStyle.backgroundColor !== "rgba(0, 0, 0, 0)"
    ? outputStyle.backgroundColor
    : bodyStyle.backgroundColor || "#0b0e14";
  ctx.fillRect(0, 0, width, height);
  ctx.font = font;
  ctx.textBaseline = "top";
  ctx.fillStyle = outputStyle.color || bodyStyle.color || "#d7dce5";
  rows.forEach((row, index) => {
    ctx.fillText(row || " ", padding, padding + index * lineHeight);
  });
  return canvas;
}

function wrapScreenshotText(ctx, text, maxWidth) {
  const rows = [];
  for (const rawLine of String(text).split("\n")) {
    if (!rawLine) {
      rows.push("");
      continue;
    }
    let line = "";
    for (const chunk of rawLine.split(/(\s+)/)) {
      const candidate = line + chunk;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) rows.push(line.trimEnd());
      line = "";
      if (ctx.measureText(chunk).width <= maxWidth) {
        line = chunk.trimStart();
        continue;
      }
      const parts = splitLongScreenshotChunk(ctx, chunk, maxWidth);
      rows.push(...parts.slice(0, -1));
      line = parts.at(-1) ?? "";
    }
    rows.push(line.trimEnd());
  }
  return rows;
}

function splitLongScreenshotChunk(ctx, chunk, maxWidth) {
  const parts = [];
  let line = "";
  for (const ch of chunk) {
    if (ctx.measureText(line + ch).width <= maxWidth) {
      line += ch;
      continue;
    }
    if (line) parts.push(line);
    line = ch;
  }
  if (line) parts.push(line);
  return parts;
}

async function copyCanvasPng(canvas) {
  if (clipboardCopyBlocked()) throw new Error("copy blocked");
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("image clipboard unavailable");
  }
  const blob = await canvasToBlob(canvas);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("png export failed")), "image/png");
  });
}

function downloadCanvasPng(canvas) {
  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = `idel-${screenshotScope}-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
