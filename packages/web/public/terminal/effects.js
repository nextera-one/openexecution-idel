// Optional background effects.

import { DEFAULT_PREFERENCES } from "./preferences.js";

export const reducedMotionMedia = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
let effectCanvas = null;
let matrixAnimationId = 0;
let matrixColumns = [];
let matrixLastFrame = 0;
export const EFFECTS = new Set(["none", "matrix", "scanlines", "glow", "pulse"]);

export function applyTerminalEffect(effect) {
  const selected = EFFECTS.has(effect) ? effect : DEFAULT_PREFERENCES.effect;
  if (selected === "matrix" && !reducedMotionMedia?.matches) {
    startMatrixEffect();
    return;
  }
  stopMatrixEffect();
}

function ensureEffectCanvas() {
  if (effectCanvas) return effectCanvas;
  effectCanvas = document.createElement("canvas");
  effectCanvas.className = "terminal-effect-canvas";
  effectCanvas.setAttribute("aria-hidden", "true");
  document.body.prepend(effectCanvas);
  window.addEventListener("resize", resizeMatrixEffect);
  return effectCanvas;
}

function startMatrixEffect() {
  const canvas = ensureEffectCanvas();
  resizeMatrixEffect();
  if (matrixAnimationId) return;
  const frame = (time) => {
    drawMatrixFrame(time);
    matrixAnimationId = requestAnimationFrame(frame);
  };
  matrixAnimationId = requestAnimationFrame(frame);
  canvas.hidden = false;
}

function stopMatrixEffect() {
  if (matrixAnimationId) cancelAnimationFrame(matrixAnimationId);
  matrixAnimationId = 0;
  matrixLastFrame = 0;
  if (effectCanvas) {
    const ctx = effectCanvas.getContext("2d");
    ctx?.clearRect(0, 0, effectCanvas.width, effectCanvas.height);
    effectCanvas.hidden = true;
  }
}

function resizeMatrixEffect() {
  if (!effectCanvas) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(window.innerWidth * ratio));
  const height = Math.max(1, Math.floor(window.innerHeight * ratio));
  if (effectCanvas.width === width && effectCanvas.height === height) return;
  effectCanvas.width = width;
  effectCanvas.height = height;
  effectCanvas.style.width = `${window.innerWidth}px`;
  effectCanvas.style.height = `${window.innerHeight}px`;
  const fontSize = Math.max(13, Math.floor(15 * ratio));
  const count = Math.ceil(width / fontSize);
  matrixColumns = Array.from({ length: count }, () => Math.floor(Math.random() * (height / fontSize)));
  const ctx = effectCanvas.getContext("2d");
  if (ctx) ctx.font = `${fontSize}px ${getComputedStyle(document.body).getPropertyValue("--mono").trim() || "monospace"}`;
}

function drawMatrixFrame(time) {
  if (!effectCanvas || !document.body.classList.contains("effect-matrix")) return;
  if (time - matrixLastFrame < 48) return;
  matrixLastFrame = time;
  const ctx = effectCanvas.getContext("2d");
  if (!ctx) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const fontSize = Math.max(13, Math.floor(15 * ratio));
  const css = getComputedStyle(document.body);
  const bg = css.getPropertyValue("--bg").trim() || "#0b0e14";
  const accent = css.getPropertyValue("--accent").trim() || "#5cc8ff";
  ctx.fillStyle = colorWithAlpha(bg, 0.18);
  ctx.fillRect(0, 0, effectCanvas.width, effectCanvas.height);
  ctx.font = `${fontSize}px ${css.getPropertyValue("--mono").trim() || "monospace"}`;
  ctx.fillStyle = colorWithAlpha(accent, 0.88);
  for (let i = 0; i < matrixColumns.length; i++) {
    const x = i * fontSize;
    const y = matrixColumns[i] * fontSize;
    ctx.fillText(randomMatrixGlyph(), x, y);
    if (y > effectCanvas.height && Math.random() > 0.975) matrixColumns[i] = 0;
    else matrixColumns[i] += 1;
  }
}

function randomMatrixGlyph() {
  const glyphs = "01アイウエオカキクケコサシスセソ<>/{}[]#$";
  return glyphs[Math.floor(Math.random() * glyphs.length)] || "0";
}

function colorWithAlpha(color, alpha) {
  const value = String(color ?? "").trim();
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    const r = Number.parseInt(value.slice(1, 3), 16);
    const g = Number.parseInt(value.slice(3, 5), 16);
    const b = Number.parseInt(value.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (/^rgb\(/i.test(value)) return value.replace(/^rgb\((.*)\)$/i, `rgba($1, ${alpha})`);
  return value;
}
