import { describe, expect, it } from "vitest";

import {
  askAiIntent,
  completeLine,
  idelPromptCommandValue,
  isBatchLine,
  isLocalClearCommand,
  isSingleLocalClearCommand,
  parseIdelLine,
  parseLearnCommand,
  quoteDictionaryValue,
  rowsToClear,
  splitBatchLine,
  tokenizeIdel,
} from "./public/text/command-line.js";
import { highlightPieces, languageForPath } from "./public/text/highlight.js";
import { markdownBlocks } from "./public/text/markdown.js";

describe("command line text", () => {
  it("splits words, keeping quotes and escapes together", () => {
    expect(tokenizeIdel(`create.file name="a b.txt" text='x "y"' path=a\\ b`)).toEqual([
      "create.file", "name=a b.txt", 'text=x "y"', "path=a b",
    ]);
    expect(parseIdelLine("read.file note.txt encoding=utf8")).toEqual({
      command: "read.file", params: { encoding: "utf8" }, args: ["note.txt"],
    });
    for (const value of ["plain", "two words", 'say "hi"', "back\\slash"]) {
      expect(tokenizeIdel(quoteDictionaryValue(value))).toEqual([value]);
    }
  });

  it("splits batches outside quotes only", () => {
    expect(splitBatchLine('a.b x="1 && 2" && c.d')).toEqual(['a.b x="1 && 2"', "c.d"]);
    expect(splitBatchLine("!ls && pwd")).toEqual(["!ls && pwd"]);
    expect(() => splitBatchLine("a.b && ")).toThrow(/Empty command/);
    expect(isBatchLine("a.b && ")).toBe(true);
    expect(isBatchLine("a.b")).toBe(false);
  });

  it("reads the commands the page handles itself", () => {
    expect(askAiIntent('ask.ai prompt="make a folder" context=none')).toBe("make a folder");
    expect(askAiIntent("ask.ai make a folder")).toBe("make a folder");
    expect(parseLearnCommand("idel learn git --write")).toEqual({ cli: "git", write: true });
    expect(parseLearnCommand("read.file name=learn")).toBeNull();
    expect(idelPromptCommandValue("IDEL> show.path")).toBe("show.path");
    expect(idelPromptCommandValue("show.path")).toBeNull();
  });

  it("replaces the last word with a completion", () => {
    expect(completeLine("create.fi", "create.file")).toBe("create.file");
    expect(completeLine("create.file na", "name=")).toBe("create.file name=");
    expect(completeLine("create.file name=a.txt overwrite=t", "overwrite=true")).toBe("create.file name=a.txt overwrite=true ");
    expect(completeLine("a.b && create.fi", "create.file")).toBe("a.b && create.file");
    expect(completeLine('read.file name="my no', 'name="my notes.txt"')).toBe('read.file name="my notes.txt" ');
    expect(completeLine("!git sta", "status")).toBe("!git status ");
  });

  it("works out which rows a clear command removes", () => {
    const rows = (command, count = 10) => {
      const { from, to, error } = rowsToClear(command, count);
      return error ? error.split(".")[0] : [from, to];
    };
    expect(rows("clear.all")).toEqual([0, 10]);
    expect(rows("clear")).toEqual([0, 10]);
    expect(rows("clear.last limit=3")).toEqual([7, 10]);
    expect(rows("clear.last 30")).toEqual([0, 10]);
    expect(rows("clear.first")).toEqual([0, 1]);
    expect(rows("clear.range from=2 to=5")).toEqual([1, 5]);
    expect(rows("clear.range from=20 to=50")).toEqual([10, 10]);
    expect(rows("clear.last limit=0")).toBe("limit must be a positive number");
    expect(rows("clear.range from=5 to=2")).toBe("from must be less than or equal to to");
    expect(isLocalClearCommand("clear.last && show.path")).toBe(true);
    expect(isSingleLocalClearCommand("clear.last && show.path")).toBe(false);
  });
});

describe("highlighted code", () => {
  const samples = {
    json: '{"a": [1, true, "x<b>"]}',
    html: '<a href="x">1 &amp; 2</a><!-- c -->',
    css: "a { color: red; --x: 2px } /* c */",
    javascript: "const a = `b` // <c>\nfoo({ d: 1 })",
    markdown: "# Title\n`code` and [link](x)\n> quote",
    shell: 'if [ "$A" ]; then echo ${B} # c\nfi',
    yaml: "a: 1\nb: [true, 'c'] # d",
    text: "nothing <here>",
  };

  it("keeps every character, in order", () => {
    for (const [language, code] of Object.entries(samples)) {
      const pieces = highlightPieces(code, language);
      expect(pieces.map((piece) => piece.text).join("")).toBe(code);
      expect(pieces.every((piece) => piece.text !== "")).toBe(true);
      expect(pieces.some((piece) => piece.cls.startsWith("tok-"))).toBe(language !== "text");
    }
    expect(highlightPieces("", "json")).toEqual([]);
  });

  it("tells keys from strings in JSON, and picks a language from the file name", () => {
    const classes = Object.fromEntries(highlightPieces('{"k" : "v"}', "json").map((piece) => [piece.text, piece.cls]));
    expect(classes['"k"']).toBe("tok-key");
    expect(classes['"v"']).toBe("tok-string");
    expect(["a.JSON", "b.tsx", "c.yml", "d"].map(languageForPath)).toEqual(["json", "typescript", "yaml", "text"]);
  });
});

describe("Markdown blocks", () => {
  /** Blocks as short text: styles in brackets, one entry per block. */
  const show = (markdown) => markdownBlocks(markdown).map((block) => {
    const spans = (list) => list.map(({ href, runs }) => {
      const text = runs.map((run) => {
        const style = ["strong", "em", "code"].filter((name) => run[name]).join("+");
        return style ? `[${style}:${run.text}]` : run.text;
      }).join("");
      return href ? `<${href}|${text}>` : text;
    }).join("");
    const body = {
      paragraph: () => spans(block.spans),
      heading: () => `h${block.level} ${spans(block.spans)}`,
      rule: () => "---",
      code: () => `${block.language || "text"}: ${block.text}`,
      list: () => block.items.map((item, i) => `${block.ordered ? i + 1 : "-"} ${item.task ? (item.checked ? "x " : "o ") : ""}${spans(item.spans)}`).join("; "),
      table: () => [block.head, ...block.rows.map((row) => row.cells)].map((cells) => cells.map((cell) => spans(cell.spans)).join("|")).join(" / "),
    }[block.kind]();
    return ">".repeat(block.quote) + body;
  });

  it("reads each kind of block", () => {
    expect(show("# One #\n\ntwo\nlines\n\n---\n- a\n- [x] b\n- [ ] c\n\n1. d\n2) e")).toEqual([
      "h1 One", "two lines", "---", "- a; - x b; - o c", "1 d; 2 e",
    ]);
    expect(show("| a | b |\n| --- | :---: |\n| 1 | `2` |")).toEqual(["a|b / 1|[code:2]"]);
    expect(show("> one\n>\n> > two\n\nthree")).toEqual([">one", ">>two", "three"]);
  });

  it("reads styles, nesting, and links", () => {
    expect(show("a **b `c` _d_** e")).toEqual(["a [strong:b ][strong+code:c][strong: ][strong+em:d] e"]);
    expect(show("see [the **docs**](https://x.y/z) now")).toEqual(["see <https://x.y/z|the [strong:docs]> now"]);
    expect(show("[a](javascript:alert(1)) [b](//evil.example) [c](/ok)")).toEqual(["[a](javascript:alert(1)) [b](//evil.example) </ok|c>"]);
    expect(show("open `my_file_name` or my_file_name, 2 * 3")).toEqual(["open [code:my_file_name] or my_file_name, 2 * 3"]);
  });

  it("finishes on lines that only look like a fence", () => {
    expect(show("```js title=x\nlet a;\n```\nafter")).toEqual(["javascript: let a;", "after"]);
    expect(show("```npm test```\nthen")).toEqual(["[code:npm test] then"]);
    expect(show("```\nnever closed")).toEqual(["text: never closed"]);
    expect(show("|\n>\n#\n-\n`")).toEqual(["|", "# - `"]);
  });

  it("keeps HTML as text", () => {
    const [block] = markdownBlocks("<img src=x onerror=alert(1)>");
    expect(block.spans).toEqual([{ href: "", runs: [{ text: "<img src=x onerror=alert(1)>", strong: false, em: false, code: false }] }]);
  });
});
