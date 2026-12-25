// ANSI escape sequences for native output when xterm.js is unavailable.

export function appendNativeOutput(tab, raw) {
  if (tab.native?.terminal) {
    tab.native.terminal.write(String(raw ?? ""));
    return;
  }
  const text = String(raw ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\u0007/g, "");
  if (!text) return;
  appendAnsiText(tab, text);
  tab.pane.scrollTop = tab.pane.scrollHeight;
}

function ensureNativeStreamBody(tab) {
  let body = tab.native.streamBody;
  if (!body || !body.isConnected) {
    const div = document.createElement("div");
    div.className = "line native-stream";
    body = document.createElement("span");
    body.className = "line-body";
    div.appendChild(body);
    tab.native.streamBody = body;
    tab.pane.appendChild(div);
  }
  return body;
}

function appendAnsiText(tab, value) {
  let body = ensureNativeStreamBody(tab);
  let i = 0;
  while (i < value.length) {
    const esc = value.indexOf("\x1b", i);
    if (esc === -1) {
      appendStyledNativeText(body, value.slice(i), tab.native.ansi);
      break;
    }
    if (esc > i) appendStyledNativeText(body, value.slice(i, esc), tab.native.ansi);
    i = consumeAnsiSequence(tab, body, value, esc);
    if (!body.isConnected) body = ensureNativeStreamBody(tab);
  }
}

function consumeAnsiSequence(tab, body, value, index) {
  const next = value[index + 1];
  if (next === "]") {
    const bell = value.indexOf("\u0007", index + 2);
    const st = value.indexOf("\x1b\\", index + 2);
    const end = bell === -1 ? st : st === -1 ? bell : Math.min(bell, st);
    if (end === -1) return value.length;
    return end === st ? end + 2 : end + 1;
  }
  if (next !== "[") return Math.min(index + 2, value.length);

  let end = index + 2;
  while (end < value.length && !/[\x40-\x7e]/.test(value[end])) end++;
  if (end >= value.length) return value.length;

  const command = value[end];
  const params = value.slice(index + 2, end);
  if (command === "m") {
    applyAnsiSgr(tab.native.ansi, params);
  } else if (command === "J" && shouldClearAnsiScreen(params)) {
    tab.pane.innerHTML = "";
    tab.native.streamBody = null;
  } else if (command === "K") {
    body.textContent = "";
  }
  return end + 1;
}

function appendStyledNativeText(body, text, state) {
  if (!text) return;
  let chunk = "";
  for (const ch of text) {
    if (ch === "\b" || ch === "\u007f") {
      if (chunk) {
        appendNativeChunk(body, chunk, state);
        chunk = "";
      }
      removeLastNativeCharacter(body);
      continue;
    }
    chunk += ch;
  }
  if (chunk) appendNativeChunk(body, chunk, state);
}

function appendNativeChunk(body, text, state) {
  const style = nativeAnsiStyle(state);
  if (!style) {
    body.appendChild(document.createTextNode(text));
    return;
  }
  const span = document.createElement("span");
  span.textContent = text;
  Object.assign(span.style, style);
  body.appendChild(span);
}

function removeLastNativeCharacter(node) {
  const last = node.lastChild;
  if (!last) return;
  if (last.nodeType === Node.TEXT_NODE) {
    last.textContent = last.textContent.slice(0, -1);
    if (!last.textContent) last.remove();
    return;
  }
  removeLastNativeCharacter(last);
  if (!last.textContent) last.remove();
}

export function defaultAnsiState() {
  return {
    fg: "",
    bg: "",
    bold: false,
    faint: false,
    italic: false,
    underline: false,
    inverse: false,
  };
}

function resetAnsiState(state) {
  Object.assign(state, defaultAnsiState());
}

function applyAnsiSgr(state, rawParams) {
  const params = parseAnsiParams(rawParams);
  if (!params.length) params.push(0);
  for (let i = 0; i < params.length; i++) {
    const code = params[i] ?? 0;
    if (code === 0) resetAnsiState(state);
    else if (code === 1) state.bold = true;
    else if (code === 2) state.faint = true;
    else if (code === 3) state.italic = true;
    else if (code === 4) state.underline = true;
    else if (code === 7) state.inverse = true;
    else if (code === 22) state.bold = state.faint = false;
    else if (code === 23) state.italic = false;
    else if (code === 24) state.underline = false;
    else if (code === 27) state.inverse = false;
    else if (code === 39) state.fg = "";
    else if (code === 49) state.bg = "";
    else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) state.fg = ansiBasicColor(code);
    else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) state.bg = ansiBasicColor(code - 10);
    else if ((code === 38 || code === 48) && params[i + 1] === 5 && params[i + 2] !== undefined) {
      state[code === 38 ? "fg" : "bg"] = ansi256Color(params[i + 2]);
      i += 2;
    } else if (
      (code === 38 || code === 48) &&
      params[i + 1] === 2 &&
      params[i + 2] !== undefined &&
      params[i + 3] !== undefined &&
      params[i + 4] !== undefined
    ) {
      state[code === 38 ? "fg" : "bg"] = `rgb(${clampRgb(params[i + 2])}, ${clampRgb(params[i + 3])}, ${clampRgb(params[i + 4])})`;
      i += 4;
    }
  }
}

function parseAnsiParams(rawParams) {
  if (!rawParams) return [];
  return rawParams
    .split(/[;:]/)
    .filter((part) => part !== "")
    .map((part) => Number.parseInt(part, 10))
    .filter((value) => Number.isFinite(value));
}

function shouldClearAnsiScreen(params) {
  const values = parseAnsiParams(params);
  return values.length === 0 || values.includes(2) || values.includes(3);
}

function nativeAnsiStyle(state) {
  let fg = state.fg;
  let bg = state.bg;
  if (state.inverse) [fg, bg] = [bg || "var(--fg)", fg || "var(--field-bg)"];
  const style = {};
  if (fg) style.color = fg;
  if (bg) style.backgroundColor = bg;
  if (state.bold) style.fontWeight = "700";
  if (state.faint) style.opacity = "0.72";
  if (state.italic) style.fontStyle = "italic";
  if (state.underline) style.textDecoration = "underline";
  return Object.keys(style).length ? style : null;
}

function ansiBasicColor(code) {
  const colors = {
    30: "#1f2937",
    31: "#ef4444",
    32: "#22c55e",
    33: "#eab308",
    34: "#3b82f6",
    35: "#d946ef",
    36: "#06b6d4",
    37: "#e5e7eb",
    90: "#6b7280",
    91: "#f87171",
    92: "#4ade80",
    93: "#facc15",
    94: "#60a5fa",
    95: "#e879f9",
    96: "#22d3ee",
    97: "#f9fafb",
  };
  return colors[code] ?? "";
}

function ansi256Color(value) {
  const n = Math.max(0, Math.min(255, Number(value) || 0));
  if (n < 16) return ansiBasicColor(n < 8 ? 30 + n : 90 + n - 8);
  if (n >= 232) {
    const level = 8 + (n - 232) * 10;
    return `rgb(${level}, ${level}, ${level})`;
  }
  const idx = n - 16;
  const r = Math.floor(idx / 36);
  const g = Math.floor((idx % 36) / 6);
  const b = idx % 6;
  const scale = (part) => part === 0 ? 0 : 55 + part * 40;
  return `rgb(${scale(r)}, ${scale(g)}, ${scale(b)})`;
}

function clampRgb(value) {
  return Math.max(0, Math.min(255, Number(value) || 0));
}
