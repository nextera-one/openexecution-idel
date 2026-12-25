// Drawing the text of a terminal as an image.

/** The text of the lines in a terminal: those in view, or all of them. */
export function linesOfTerminal(output, scope) {
  return terminalLineElements(output, scope).map(textFromTerminalLine).filter(Boolean).join("\n");
}

function terminalLineElements(output, scope) {
  // The lines of a result are lines within its own.
  const children = Array.from(output?.querySelectorAll(".line") ?? []).filter((node) => !node.parentElement.closest(".line"));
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

/** A canvas with the text, in the colours and letters of the terminal it came from. */
export function drawTextImage(output, text, scope) {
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

/** Fails where the browser cannot put images on the clipboard. */
export async function copyImage(canvas) {
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((image) => image ? resolve(image) : reject(new Error("png export failed")), "image/png");
  });
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

export function downloadImage(canvas, scope) {
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = `idel-${scope}-${new Date().toISOString().replace(/[:.]/g, "-")}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
