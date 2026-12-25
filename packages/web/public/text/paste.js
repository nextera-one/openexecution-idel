// Judging text that is about to be pasted into a shell.

const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

/** Whether a paste should be shown to the person first: it could run more than they expect. */
export function needsPasteCheck(text) {
  return /[\r\n]/.test(text) || CONTROL.test(text) || text.length > 80;
}

/** The first lines of a paste, with control characters made visible. */
export function pastePreview(text) {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .replace(new RegExp(CONTROL, "g"), (char) => `^${String.fromCharCode(char.charCodeAt(0) ^ 64)}`)
    .split("\n");
  const rest = lines.length > 8 ? `\n... ${lines.length - 8} more line(s)` : "";
  return (lines.slice(0, 8).join("\n") + rest).slice(0, 1200);
}
