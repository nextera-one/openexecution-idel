// Appearance, privacy, and AI preferences.

import {
  clearAskContextMemory,
  clearAskContextSelection,
  closeAskContextDialog,
  loadAskContextState,
  openAskContextDialog,
  selectAllAskContext,
  setAskContextMode,
} from "./ask-context.js";
import {
  loadAutoApproveState,
  setAutoApproveEnabled,
  setAutoApproveMaxRisk,
  setAutoApprovePatterns,
} from "./auto-approve.js";
import {
  clipboardCopyBlocked,
  closePasteConfirmDialog,
  confirmNativePaste,
  isTerminalCopyTarget,
} from "./clipboard.js";
import {
  $,
  askContextDialog,
  askContextModeButtons,
  askContextPick,
  autoApproveInput,
  autoApprovePatternInput,
  autoApproveRiskButtons,
  pasteConfirmDialog,
  pasteConfirmRun,
} from "./dom.js";
import { EFFECTS, applyTerminalEffect, reducedMotionMedia } from "./effects.js";
import { initHeaderMenus } from "./header-menus.js";
import { updateNativeTerminalAppearance } from "./native-terminal.js";
import { line } from "./output.js";
import { storageGet, storageSet } from "./storage.js";

const preferencesDialog = $("preferences-dialog");
const preferencesOpen = $("preferences-open");
const preferencesClose = $("preferences-close");
const showLogsInput = $("pref-show-logs");
const blockPasteInput = $("pref-block-paste");
const blockCopyInput = $("pref-block-copy");
const askContextClose = $("ask-context-close");
const askContextSelectAll = $("ask-context-select-all");
const askContextClear = $("ask-context-clear");
const askContextClearMemory = $("ask-context-clear-memory");
const askContextApply = $("ask-context-apply");
const themeButtons = Array.from(document.querySelectorAll("[data-theme]"));
const paletteButtons = Array.from(document.querySelectorAll("[data-palette]"));
const fontSizeButtons = Array.from(document.querySelectorAll("[data-font-size]"));
const effectButtons = Array.from(document.querySelectorAll("[data-effect]"));
const paletteSelected = $("palette-selected");
const paletteSelectedSwatch = $("palette-selected-swatch");
const pasteConfirmCancel = $("paste-confirm-cancel");
const pasteConfirmCancelX = $("paste-confirm-cancel-x");
const THEMES = new Set(["dark", "light"]);
const PALETTES = new Set(["cyan", "blue", "sky", "teal", "mint", "green", "lime", "amber", "orange", "rose", "red", "fuchsia", "violet", "indigo", "slate", "stone"]);
const FONT_SIZES = new Set(["small", "normal", "large", "xlarge"]);
const PREF_KEYS = {
  theme: "idel.theme",
  palette: "idel.palette",
  fontSize: "idel.fontSize",
  effect: "idel.effect",
  showLogs: "idel.showLogs",
  blockPaste: "idel.blockPaste",
  blockCopy: "idel.blockCopy",
};
export const DEFAULT_PREFERENCES = {
  theme: "dark",
  palette: "cyan",
  fontSize: "normal",
  effect: "none",
  showLogs: true,
  blockPaste: false,
  blockCopy: false,
};

export function initPreferences() {
  applyPreferences(readPreferences(), false);
  loadAskContextState();
  loadAutoApproveState();
  initHeaderMenus();
  for (const btn of themeButtons) {
    btn.addEventListener("click", () => {
      applyPreferences({ ...currentPreferences(), theme: btn.dataset.theme });
    });
  }
  for (const btn of paletteButtons) {
    btn.addEventListener("click", () => {
      applyPreferences({ ...currentPreferences(), palette: btn.dataset.palette });
    });
  }
  for (const btn of fontSizeButtons) {
    btn.addEventListener("click", () => {
      applyPreferences({ ...currentPreferences(), fontSize: btn.dataset.fontSize });
    });
  }
  for (const btn of effectButtons) {
    btn.addEventListener("click", () => {
      applyPreferences({ ...currentPreferences(), effect: btn.dataset.effect });
    });
  }
  showLogsInput?.addEventListener("change", () => {
    applyPreferences({ ...currentPreferences(), showLogs: showLogsInput.checked });
  });
  blockPasteInput?.addEventListener("change", () => {
    applyPreferences({ ...currentPreferences(), blockPaste: blockPasteInput.checked });
  });
  blockCopyInput?.addEventListener("change", () => {
    applyPreferences({ ...currentPreferences(), blockCopy: blockCopyInput.checked });
  });
  for (const btn of askContextModeButtons) {
    btn.addEventListener("click", () => {
      setAskContextMode(btn.dataset.askContextMode);
      if (btn.dataset.askContextMode === "selected") openAskContextDialog();
    });
  }
  autoApproveInput?.addEventListener("change", () => {
    setAutoApproveEnabled(autoApproveInput.checked);
  });
  autoApprovePatternInput?.addEventListener("input", () => {
    setAutoApprovePatterns(autoApprovePatternInput.value);
  });
  for (const btn of autoApproveRiskButtons) {
    btn.addEventListener("click", () => setAutoApproveMaxRisk(btn.dataset.autoApproveRisk));
  }
  askContextPick?.addEventListener("click", openAskContextDialog);
  askContextClose?.addEventListener("click", closeAskContextDialog);
  askContextApply?.addEventListener("click", closeAskContextDialog);
  askContextSelectAll?.addEventListener("click", selectAllAskContext);
  askContextClear?.addEventListener("click", clearAskContextSelection);
  askContextClearMemory?.addEventListener("click", clearAskContextMemory);
  askContextDialog?.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeAskContextDialog();
  });
  askContextDialog?.addEventListener("click", (e) => {
    if (e.target === askContextDialog) closeAskContextDialog();
  });
  document.addEventListener("copy", (e) => {
    if (!clipboardCopyBlocked() || !isTerminalCopyTarget(e.target)) return;
    e.preventDefault();
    line("Copy is blocked by Preferences.", "muted");
  }, { capture: true });
  pasteConfirmCancel?.addEventListener("click", closePasteConfirmDialog);
  pasteConfirmCancelX?.addEventListener("click", closePasteConfirmDialog);
  pasteConfirmRun?.addEventListener("click", confirmNativePaste);
  pasteConfirmDialog?.addEventListener("cancel", (e) => {
    e.preventDefault();
    closePasteConfirmDialog();
  });
  pasteConfirmDialog?.addEventListener("click", (e) => {
    if (e.target === pasteConfirmDialog) closePasteConfirmDialog();
  });
  const syncMotion = () => applyTerminalEffect(currentPreferences().effect);
  if (reducedMotionMedia?.addEventListener) reducedMotionMedia.addEventListener("change", syncMotion);
  else if (reducedMotionMedia?.addListener) reducedMotionMedia.addListener(syncMotion);
  preferencesOpen?.addEventListener("click", openPreferences);
  preferencesClose?.addEventListener("click", closePreferences);
  preferencesDialog?.addEventListener("click", (e) => {
    if (e.target === preferencesDialog) closePreferences();
  });
}

function readPreferences() {
  const theme = storageGet(PREF_KEYS.theme);
  const palette = storageGet(PREF_KEYS.palette);
  const fontSize = storageGet(PREF_KEYS.fontSize);
  const effect = storageGet(PREF_KEYS.effect);
  const showLogs = storageGet(PREF_KEYS.showLogs);
  const blockPaste = storageGet(PREF_KEYS.blockPaste);
  const blockCopy = storageGet(PREF_KEYS.blockCopy);
  return {
    theme: THEMES.has(theme) ? theme : DEFAULT_PREFERENCES.theme,
    palette: PALETTES.has(palette) ? palette : DEFAULT_PREFERENCES.palette,
    fontSize: FONT_SIZES.has(fontSize) ? fontSize : DEFAULT_PREFERENCES.fontSize,
    effect: EFFECTS.has(effect) ? effect : DEFAULT_PREFERENCES.effect,
    showLogs: showLogs === null ? DEFAULT_PREFERENCES.showLogs : showLogs !== "false",
    blockPaste: blockPaste === null ? DEFAULT_PREFERENCES.blockPaste : blockPaste === "true",
    blockCopy: blockCopy === null ? DEFAULT_PREFERENCES.blockCopy : blockCopy === "true",
  };
}

function currentPreferences() {
  return {
    theme: classChoice(THEMES, "theme", DEFAULT_PREFERENCES.theme),
    palette: classChoice(PALETTES, "palette", DEFAULT_PREFERENCES.palette),
    fontSize: classChoice(FONT_SIZES, "font", DEFAULT_PREFERENCES.fontSize),
    effect: classChoice(EFFECTS, "effect", DEFAULT_PREFERENCES.effect),
    showLogs: !document.body.classList.contains("logs-hidden"),
    blockPaste: document.body.classList.contains("paste-blocked"),
    blockCopy: document.body.classList.contains("copy-blocked"),
  };
}

function classChoice(options, prefix, fallback) {
  for (const option of options) {
    if (document.body.classList.contains(`${prefix}-${option}`)) return option;
  }
  return fallback;
}

function applyPreferences(next, persist = true) {
  const prefs = {
    theme: THEMES.has(next.theme) ? next.theme : DEFAULT_PREFERENCES.theme,
    palette: PALETTES.has(next.palette) ? next.palette : DEFAULT_PREFERENCES.palette,
    fontSize: FONT_SIZES.has(next.fontSize) ? next.fontSize : DEFAULT_PREFERENCES.fontSize,
    effect: EFFECTS.has(next.effect) ? next.effect : DEFAULT_PREFERENCES.effect,
    showLogs: next.showLogs !== false,
    blockPaste: next.blockPaste === true,
    blockCopy: next.blockCopy === true,
  };
  replaceBodyChoice(THEMES, "theme", prefs.theme);
  replaceBodyChoice(PALETTES, "palette", prefs.palette);
  replaceBodyChoice(FONT_SIZES, "font", prefs.fontSize);
  replaceBodyChoice(EFFECTS, "effect", prefs.effect);
  document.body.classList.toggle("logs-hidden", !prefs.showLogs);
  document.body.classList.toggle("paste-blocked", prefs.blockPaste);
  document.body.classList.toggle("copy-blocked", prefs.blockCopy);
  if (showLogsInput) showLogsInput.checked = prefs.showLogs;
  if (blockPasteInput) blockPasteInput.checked = prefs.blockPaste;
  if (blockCopyInput) blockCopyInput.checked = prefs.blockCopy;
  syncChoiceButtons(themeButtons, "theme", prefs.theme);
  syncChoiceButtons(paletteButtons, "palette", prefs.palette);
  syncChoiceButtons(fontSizeButtons, "fontSize", prefs.fontSize);
  syncChoiceButtons(effectButtons, "effect", prefs.effect);
  syncPaletteSummary(prefs.palette);
  if (persist) {
    storageSet(PREF_KEYS.theme, prefs.theme);
    storageSet(PREF_KEYS.palette, prefs.palette);
    storageSet(PREF_KEYS.fontSize, prefs.fontSize);
    storageSet(PREF_KEYS.effect, prefs.effect);
    storageSet(PREF_KEYS.showLogs, String(prefs.showLogs));
    storageSet(PREF_KEYS.blockPaste, String(prefs.blockPaste));
    storageSet(PREF_KEYS.blockCopy, String(prefs.blockCopy));
  }
  applyTerminalEffect(prefs.effect);
  updateNativeTerminalAppearance();
}

function replaceBodyChoice(options, prefix, selected) {
  for (const option of options) document.body.classList.remove(`${prefix}-${option}`);
  document.body.classList.add(`${prefix}-${selected}`);
}

function syncChoiceButtons(buttons, key, selected) {
  for (const btn of buttons) {
    const active = btn.dataset[key] === selected;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
}

function syncPaletteSummary(palette) {
  const selected = PALETTES.has(palette) ? palette : DEFAULT_PREFERENCES.palette;
  if (paletteSelected) paletteSelected.textContent = paletteLabel(selected);
  if (paletteSelectedSwatch) {
    paletteSelectedSwatch.className = `selected-palette-swatch palette-${selected}`;
  }
}

function paletteLabel(palette) {
  return String(palette || "")
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ") || "Accent";
}

export function openPreferences() {
  if (!preferencesDialog) return;
  if (typeof preferencesDialog.showModal === "function") preferencesDialog.showModal();
  else preferencesDialog.setAttribute("open", "");
}

function closePreferences() {
  if (!preferencesDialog) return;
  if (typeof preferencesDialog.close === "function" && preferencesDialog.open) preferencesDialog.close();
  else preferencesDialog.removeAttribute("open");
}
