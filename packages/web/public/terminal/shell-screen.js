// The screen of a native shell, drawn by xterm.js.

/**
 * Opens a screen in `host`. `Terminal` and `FitAddon` are the classes of xterm.js.
 * onData(data) gets what is to be sent to the shell, onResize(cols, rows) every
 * new size. A paste only goes to onPaste(text); paste(text) then lets it through.
 */
export function openShellScreen(host, { Terminal, FitAddon, onData, onPaste, onResize }) {
  const term = new Terminal({
    cols: 80,
    rows: 24,
    cursorBlink: true,
    fontFamily: bodyStyle("--mono", "monospace"),
    fontSize: fontSize(),
    scrollback: 5000,
    screenReaderMode: true,
    theme: theme(),
  });
  const fitter = new FitAddon();
  term.loadAddon(fitter);
  term.open(host);
  host.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text") ?? "";
    // xterm.js would paste it as well.
    event.preventDefault();
    event.stopPropagation();
    if (text) onPaste(text);
  }, { capture: true });
  term.onData(onData);
  term.onResize(({ cols, rows }) => onResize(cols, rows));

  const fit = () => {
    // A hidden tab has no size to fit.
    if (host.offsetParent) fitter.fit();
  };
  const observer = new ResizeObserver(fit);
  observer.observe(host.parentElement);
  fit();

  return {
    fit,
    write: (text) => term.write(text),
    /** A dimmed line that is not from the shell. */
    notice: (text) => term.writeln(`\x1b[2m${text}\x1b[0m`),
    /** The shell learns that this is a paste, if it asked to be told. */
    paste: (text) => term.paste(text),
    focus: () => term.focus(),
    size: () => ({ cols: term.cols, rows: term.rows }),
    selection: () => term.getSelection(),
    /** The text in view, or all of it. */
    text(scope) {
      const buffer = term.buffer.active;
      const start = scope === "visible" ? buffer.viewportY : 0;
      const end = scope === "visible" ? Math.min(buffer.length, start + term.rows) : buffer.length;
      const rows = [];
      for (let row = start; row < end; row++) rows.push(buffer.getLine(row)?.translateToString(true) ?? "");
      return rows.join("\n").trimEnd();
    },
    /** Take over the colours and the letter size of the page. */
    restyle() {
      term.options.theme = theme();
      term.options.fontSize = fontSize();
      fit();
    },
    dispose() {
      observer.disconnect();
      term.dispose();
    },
  };
}

function bodyStyle(name, fallback) {
  return getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;
}

function fontSize() {
  return Number.parseFloat(getComputedStyle(document.getElementById("input")).fontSize) || 14;
}

function theme() {
  const background = bodyStyle("--bg", "#0b0e14");
  const accent = bodyStyle("--accent", "#5cc8ff");
  return {
    background,
    foreground: bodyStyle("--fg", "#d7dce5"),
    cursor: accent,
    cursorAccent: background,
    selectionBackground: /^#[0-9a-f]{6}$/i.test(accent) ? `${accent}52` : accent,
    black: "#1f2937",
    red: "#ef4444",
    green: "#22c55e",
    yellow: "#eab308",
    blue: "#3b82f6",
    magenta: "#d946ef",
    cyan: "#06b6d4",
    white: "#e5e7eb",
    brightBlack: "#6b7280",
    brightRed: "#f87171",
    brightGreen: "#4ade80",
    brightYellow: "#facc15",
    brightBlue: "#60a5fa",
    brightMagenta: "#e879f9",
    brightCyan: "#22d3ee",
    brightWhite: "#f9fafb",
  };
}
