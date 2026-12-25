import type { Interface, Key } from "node:readline";

/**
 * Shows one suggestion in grey after the cursor, as fish and zsh do. → or End
 * accepts it into the line; anything else ignores it. It only ever writes to the
 * current screen row, to the right of the cursor.
 */
export interface GhostText {
  /** Draw for the current line, for when it changed without a key press. */
  refresh(): void;
  /** Hide while a command runs or a question is open. */
  pause(): void;
}

export interface GhostOptions {
  input: NodeJS.ReadStream;
  output: NodeJS.WriteStream;
  /** The full line to suggest for what is typed, if any. */
  suggest: (line: string) => string | undefined;
}

export function attachGhostText(rl: Interface, { input, output, suggest }: GhostOptions): GhostText {
  let shown = "";
  let accepting = "";
  let paused = true;

  const clear = (): void => {
    if (shown !== "") output.write("\x1b[0K");
    shown = "";
  };
  const draw = (): void => {
    clear();
    if (paused || rl.cursor !== rl.line.length) return;
    const ghost = ghostFor(rl.line, suggest(rl.line), (output.columns || 80) - rl.getCursorPos().cols - 1);
    if (ghost.text === "") return;
    shown = ghost.text;
    accepting = ghost.accept;
    output.write(`\x1b[90m${ghost.text}\x1b[39m\x1b[${displayWidth(ghost.text)}D`);
  };

  // Before readline handles the key: it does not know about the extra text.
  let accepted = "";
  input.prependListener("keypress", (_text: string | undefined, key: Key | undefined) => {
    accepted = shown !== "" && (key?.name === "right" || key?.name === "end" || (key?.ctrl === true && key.name === "e"))
      ? accepting
      : "";
    clear();
  });
  input.on("keypress", () => {
    if (accepted !== "") rl.write(accepted);
    accepted = "";
    draw();
  });

  return {
    refresh: () => {
      paused = false;
      draw();
    },
    pause: () => {
      clear();
      paused = true;
    },
  };
}

/** What to show and what accepting it types, cut to the room left on the row. */
export function ghostFor(
  line: string,
  suggestion: string | undefined,
  room: number,
): { text: string; accept: string } {
  const none = { text: "", accept: "" };
  if (suggestion === undefined || suggestion === line) return none;
  // An expansion replaces the line rather than continuing it, so Tab does that.
  const continues = suggestion.startsWith(line);
  const full = continues ? suggestion.slice(line.length) : `  ⇥ ${suggestion}`;
  if (/[\u0000-\u001f\u007f]/u.test(full) || room < 4) return none;
  let text = "";
  for (const character of full) {
    if (displayWidth(text + character) > room - 1) {
      text += "…";
      break;
    }
    text += character;
  }
  return { text, accept: continues ? suggestion.slice(line.length) : "" };
}

/** Columns used: wide characters (CJK, emoji) take two. */
function displayWidth(text: string): number {
  let width = 0;
  for (const character of text) width += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u.test(character) ? 2 : /\p{Mark}/u.test(character) ? 0 : 1;
  return width;
}
