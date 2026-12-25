import { describe, expect, it } from "vitest";

import { addRule, autoApproval, defaultApprovalPatterns, ruleFor, ruleProblem } from "./public/text/approval-rules.js";
import { keepTurns, newTurn, readPicks, readTurns, requestWithTurns, turnsToSend, withAnswer, withEvent } from "./public/text/ask-context.js";
import {
  askAiIntent,
  completeLine,
  idelPromptCommandValue,
  isBatchLine,
  isLocalClearCommand,
  isSingleLocalClearCommand,
  isWorkflowCommand,
  parseIdelLine,
  parseLearnCommand,
  planLine,
  quoteDictionaryValue,
  recordLine,
  recordValues,
  rowsToClear,
  splitBatchLine,
  tokenizeIdel,
} from "./public/text/command-line.js";
import { dictionaryHaystack, dictionaryInsertLine, rankItems, searchDictionary, sortRegistry } from "./public/text/dictionary.js";
import { findMatches, nextMatch, replaceMatches, selectedMatch } from "./public/text/find.js";
import { highlightLines, highlightPieces, languageForPath } from "./public/text/highlight.js";
import { markdownBlocks } from "./public/text/markdown.js";
import { needsPasteCheck, pastePreview } from "./public/text/paste.js";
import { ctrlCopies, platformExamples, platformLabel } from "./public/text/platform.js";
import { knownProviders, pickProvider, providerLabel } from "./public/text/providers.js";
import { redactSecrets } from "./public/text/redact.js";
import { searchRecords, terminalRecords, turnRecords } from "./public/text/search.js";
import { readWorkflows, withWorkflow, withoutWorkflow } from "./public/text/workflows.js";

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
    expect(completeLine("create.fi", "create.file")).toBe("create.file ");
    expect(completeLine("read.file name=do", "name=docs/")).toBe("read.file name=docs/");
    expect(completeLine("create.file na", "name=")).toBe("create.file name=");
    expect(completeLine("create.file name=a.txt overwrite=t", "overwrite=true")).toBe("create.file name=a.txt overwrite=true ");
    expect(completeLine("a.b && create.fi", "create.file")).toBe("a.b && create.file ");
    expect(completeLine('read.file name="my no', 'name="my notes.txt"')).toBe('read.file name="my notes.txt" ');
    expect(completeLine("!git sta", "status")).toBe("!git status ");
  });

  it("shows an audit record as a command", () => {
    const record = { command: "create.file", ast: { params: { name: "a b.txt", overwrite: true } } };
    expect(recordLine(record)).toBe('create.file name="a b.txt" overwrite=true');
    expect(recordValues(record)).toBe('{"name":"a b.txt","overwrite":true}');
    expect([recordLine({ ast: { command: "show.path" } }), recordLine({}), recordValues({})]).toEqual(["show.path", "command", "{}"]);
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
  it("comes in lines that add up to the code", () => {
    const code = "/* one\n two */ const a = 1;\n\nlet b;\n";
    const lines = highlightLines(code, "javascript");
    expect(lines.map((pieces) => pieces.map((piece) => piece.text).join("")).join("\n")).toBe(code);
    expect(lines[0]).toEqual([{ text: "/* one", cls: "tok-comment" }]);
    expect(lines[1][0]).toEqual({ text: " two */", cls: "tok-comment" });
    expect([lines[2], lines[4]]).toEqual([[], []]);
    expect(highlightLines("", "json")).toEqual([[]]);
  });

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

describe("approving AI commands", () => {
  const request = (command, risk = "LOW", result = "dry_run", action = "require_dry_run") => ({
    approvalId: "a1", command, outcome: { risk: { level: risk }, decision: { action }, record: { result } },
  });
  const rules = { enabled: true, patterns: defaultApprovalPatterns, maxRisk: "LOW" };

  it("allows only what the user's rules name, after a clean dry run", () => {
    expect(autoApproval(request("list.folder name=."), rules)).toBe("list.*, LOW");
    expect(autoApproval(request("list.folder"), { ...rules, enabled: false })).toBe("");
    expect(autoApproval(request("create.file name=x"), rules)).toBe("");
    expect(autoApproval(request("list.folder", "LOW", "success"), rules)).toBe("");
    expect(autoApproval(request("list.folder", "LOW", "dry_run", "block"), rules)).toBe("");
    expect(autoApproval(request("list.folder", "LOW", "blocked_before_execution"), rules)).toBe("");
    expect(autoApproval({ ...request("list.folder"), approvalId: "" }, rules)).toBe("");
    expect(autoApproval({ approvalId: "a1", command: "list.folder" }, rules)).toBe("");
  });

  it("never goes above the chosen risk, and never above MEDIUM", () => {
    const all = { ...rules, patterns: "*" };
    expect(autoApproval(request("x.y", "MEDIUM"), all)).toBe("");
    expect(autoApproval(request("x.y", "MEDIUM"), { ...all, maxRisk: "MEDIUM" })).toBe("*, MEDIUM");
    for (const risk of ["HIGH", "CRITICAL", "", "odd"]) {
      for (const maxRisk of ["MEDIUM", "HIGH", "CRITICAL"]) expect(autoApproval(request("x.y", risk), { ...all, maxRisk })).toBe("");
    }
  });

  it("reads globs, comments and separators, and takes other characters as they are", () => {
    const by = (patterns, command) => autoApproval(request(command), { ...rules, patterns }) !== "";
    expect(by("# list.*", "list.folder")).toBe(false);
    expect(by("show.*, list.*", "LIST.folder")).toBe(true);
    expect(by("list.folde?", "list.folder name=x")).toBe(true);
    expect(by("list.folder", "listxfolder")).toBe(false);
    expect(by("read.file name=a(1).txt", "read.file name=a(1).txt")).toBe(true);
    expect(by("read.file name=a.txt", "read.file name=a.txt && remove.file name=b")).toBe(false);
  });

  it("offers a rule for one exact LOW command", () => {
    expect(ruleProblem(request("list.folder"))).toBe("");
    expect(ruleProblem(request("x.y", "MEDIUM"))).toMatch(/only LOW risk/);
    expect(ruleProblem(request("x.y", "LOW", "success"))).toMatch(/dry-run/);
    expect(ruleProblem(undefined)).toMatch(/missing/);
    expect(ruleFor("  list.folder   name=a ")).toBe("list.folder name=a");
    expect(addRule("a.b\n", "c.d")).toBe("a.b\nc.d");
    expect(addRule("", "c.d")).toBe("c.d");
    expect(addRule("a.b, C.D", "c.d")).toBe("a.b, C.D");
  });
});

describe("earlier questions", () => {
  const turn = (id, question, answer = "", createdAt = Date.now()) => ({ id, question, answer, events: [], createdAt });
  const turns = [turn("1", "How do I list docker containers?", "Use docker ps"), turn("2", "Write a poem", "Roses"), turn("3", "Rename index.html", "Done")];
  const ids = (mode, request, selected = []) => turnsToSend(turns, mode, selected, request).map(({ id }) => id);

  it("sends what the mode says", () => {
    expect(ids("none", "docker")).toEqual([]);
    expect(ids("all", "x")).toEqual(["1", "2", "3"]);
    expect(ids("selected", "x", ["3", "gone"])).toEqual(["3"]);
    expect(ids("auto", "stop the docker containers")).toEqual(["1"]);
    expect(ids("auto", "docker index.html")).toEqual(["1", "3"]);
    expect(ids("auto", "do it again")).toEqual(["1", "2", "3"]);
    expect(ids("auto", "unrelated words")).toEqual([]);
  });

  it("puts the turns before the request, newest first when space runs out", () => {
    expect(requestWithTurns("now", [])).toBe("now");
    const text = requestWithTurns("now", turns);
    expect(text.indexOf("docker ps")).toBeLessThan(text.indexOf("Roses"));
    expect(text.endsWith("Latest user request:\n\nnow")).toBe(true);
    const long = Array.from({ length: 9 }, (_, index) => turn(String(index), `question ${index}`, "x".repeat(4900)));
    const clipped = requestWithTurns("now", long);
    expect(clipped).toContain("question 8");
    expect(clipped).not.toContain("question 0");
  });

  it("keeps saved turns short, and survives bad saved text", () => {
    let saved = newTurn("  hi  ");
    expect(saved.question).toBe("hi");
    saved = withAnswer(withAnswer(saved, "one"), "two\n");
    expect(saved.answer).toBe("one\n\ntwo");
    for (let index = 0; index < 12; index++) saved = withEvent(saved, `event ${index}`);
    expect(saved.events).toHaveLength(10);
    expect(withAnswer(saved, "y".repeat(9000)).answer.length).toBeLessThanOrEqual(5000);
    expect(readTurns(JSON.stringify([saved]))).toEqual([saved]);
    for (const bad of [null, "", "{", "{}", '[null, 4, {"id":"a"}]']) expect(readTurns(bad)).toEqual([]);
    expect(keepTurns(Array.from({ length: 30 }, (_, index) => turn(String(index + 1), "q")))).toHaveLength(20);
  });
});

describe("dictionary", () => {
  const entries = [
    {
      id: "create.folder", summary: "Create a folder", category: "files", risk: "LOW", examples: ["create.folder name=docs"],
      params: [{ name: "name", type: "string" }, { name: "parents", type: "boolean" }],
      adapters: [
        { name: "powershell", command: "New-Item", pattern: "New-Item {name}", args: [] },
        { name: "posix", command: "mkdir", pattern: "mkdir [-p] -- {name}", args: [
          { kind: "flag", flag: "-p", when: "parents" }, { kind: "option", flag: "-m", param: "mode" },
          { kind: "literal", value: "--" }, { kind: "value", param: "name" },
        ] },
      ],
    },
    { id: "list.directory", summary: "List", category: "files", risk: "LOW" },
  ];

  it("finds a command by its native name and translates the line", () => {
    const [first, ...rest] = searchDictionary(entries, 'mkdir -p -m 755 -- "a b"', "posix");
    expect(rest).toEqual([]);
    expect(first.conversion).toBe('create.folder parents=true mode=755 name="a b"');
    expect(first.mappings.map(({ label }) => label)).toEqual(["POSIX shell · this OS", "PowerShell"]);
    expect(searchDictionary(entries, "folder", "posix").map(({ id }) => id)).toEqual(["create.folder", "list.directory"]);
    expect(searchDictionary(entries, "", "posix")).toHaveLength(2);
    expect(searchDictionary(entries, "zebra", "posix")).toEqual([]);
    expect(dictionaryHaystack(entries[1])).toContain("list.folder");
    expect(entries.map(dictionaryInsertLine)).toEqual(["create.folder name=docs", "list.directory "]);
  });

  it("ranks palette items by title first", () => {
    const item = (title, detail = "") => ({ title, kind: "Command", detail });
    const items = [item("read.file", "Print a file"), item("file.read"), item("file"), item("other")];
    expect(rankItems(items, "file").map(({ title }) => title)).toEqual(["file", "file.read", "read.file"]);
    expect(rankItems(items, "print read").map(({ title }) => title)).toEqual(["read.file"]);
    expect(rankItems(items, "").map(({ title }) => title)).toEqual(["file", "file.read", "other", "read.file"]);
  });
});

describe("history search", () => {
  const records = [{ text: "Show.path a+b" }, { text: `${"x".repeat(200)} show.path ${"y".repeat(300)}` }];

  it("marks the matches in a shortened text", () => {
    const { total, results, error } = searchRecords(records, "show.PATH");
    expect([total, error]).toEqual([2, ""]);
    expect(results[0].pieces).toEqual([{ text: "Show.path", hit: true }, { text: " a+b", hit: false }]);
    expect(results[1].pieces[0].text.startsWith("... x")).toBe(true);
    expect(results[1].pieces.map(({ hit }) => hit)).toEqual([false, true, false]);
  });

  it("reads plain text as text, and can match case or a pattern", () => {
    expect(searchRecords(records, "a+b").total).toBe(1);
    expect(searchRecords(records, "a+b", { regex: true }).total).toBe(0);
    expect(searchRecords(records, "show", { matchCase: true }).total).toBe(1);
    expect(searchRecords(records, "^x+", { regex: true }).total).toBe(1);
    expect(searchRecords(records, "x*", { regex: true }).total).toBe(2);
    expect(searchRecords(records, "(", { regex: true }).error).toMatch(/Invalid regex/);
    expect(searchRecords(records, " ").error).toBe("Type to search.");
    expect(searchRecords(records, "zzz")).toEqual({ error: "No matches.", total: 0, results: [] });
    expect(searchRecords(records, "x", {}, 0)).toMatchObject({ total: 1, results: [] });
  });
});

describe("history as search records", () => {
  it("tells commands and their replies from questions and answers", () => {
    const rows = [
      { text: "Terminal 1 is ready", kind: "" },
      { text: "idel> show.path", kind: "cmd" },
      { text: "/home/me", kind: "" },
      { text: "Approve this command?", kind: "skip" },
      { text: "? what is here", kind: "ask" },
      { text: "A project.", kind: "" },
      { text: "batch 1/2> show.time", kind: "" },
      { text: "12:00", kind: "" },
      { text: 'idel> ask.ai prompt="why"', kind: "cmd" },
      { text: "Because.", kind: "" },
    ];
    expect(terminalRecords(rows, "Terminal 1").map(({ source, row }) => [source, row])).toEqual([
      ["idel-command", 1], ["idel-reply", 2], ["idel-command", 6], ["idel-reply", 7], ["idel-command", 8],
    ]);
    expect(terminalRecords(rows, "Terminal 1")[0].detail).toBe("Terminal 1 · line 2");
  });

  it("lists saved questions and answers newest first", () => {
    const turns = ["a", "b"].map((question) => ({ createdAt: 1e12, question, answer: question === "a" ? "yes" : "" }));
    expect(turnRecords(turns).map(({ text }) => text)).toEqual(["b", "a", "yes"]);
  });
});

describe("saved things", () => {
  it("keeps workflows by name and survives bad storage", () => {
    const saved = JSON.stringify([{ name: "z", command: "a.b", createdAt: "x" }, { name: "a", command: "c.d", createdAt: "x" }, { name: 4 }, null]);
    expect(readWorkflows(saved).map(({ name }) => name)).toEqual(["a", "z"]);
    for (const bad of [null, "", "{", "{}"]) expect(readWorkflows(bad)).toEqual([]);
    const replaced = withWorkflow(readWorkflows(saved), "a", "e.f");
    expect(replaced.map(({ name, command }) => `${name} ${command}`)).toEqual(["z a.b", "a e.f"]);
    expect(withoutWorkflow(replaced, "z").map(({ name }) => name)).toEqual(["a"]);
  });

  it("keeps only picks that still have a turn", () => {
    expect(readPicks('["b","gone"]', [{ id: "a" }, { id: "b" }])).toEqual(["b"]);
    for (const bad of [null, "{", "{}"]) expect(readPicks(bad, [{ id: "a" }])).toEqual([]);
  });

  it("sorts a registry and writes a plan as one line", () => {
    const entry = (category, id) => ({ category, id });
    expect(sortRegistry([entry("b", "x"), entry("a", "z"), entry("a", "y")]).map(({ id }) => id)).toEqual(["y", "z", "x"]);
    expect(planLine({ command: "ls", argv: ["-la", "."] })).toBe("ls -la .");
    expect(planLine({ command: "@node", describe: "read a file" })).toBe("read a file");
    expect(planLine(undefined)).toBe("");
  });
});

describe("redaction", () => {
  it("hides keys, tokens and passwords", () => {
    const key = `-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----`;
    expect(redactSecrets(`a ${key} b`)).toBe("a [hidden private key] b");
    expect(redactSecrets(`Authorization: Bearer ${"a".repeat(20)}`)).toBe("Authorization: Bearer [hidden]");
    expect(redactSecrets(`sk-${"a".repeat(20)} ghp_${"b".repeat(20)}`)).toBe("[hidden token] [hidden token]");
    expect(redactSecrets('OPENAI_API_KEY=abc DB_PASSWORD="two words" path=x')).toBe('OPENAI_API_KEY=[hidden] DB_PASSWORD="[hidden]" path=x');
  });

  it("hides the words a person adds, as plain text", () => {
    expect(redactSecrets("a.b axb acme", "a.b, acme")).toBe("[hidden] axb [hidden]");
  });
});

describe("find and replace", () => {
  it("takes the query as plain text, with or without case", () => {
    expect(findMatches("a.b A.B axb", "a.b", false)).toEqual([{ start: 0, end: 3 }, { start: 4, end: 7 }]);
    expect(findMatches("a.b A.B", "A.B", true)).toEqual([{ start: 4, end: 7 }]);
    expect(findMatches("abc", "", false)).toEqual([]);
    for (const query of ["(", "[a", "\\", "$&", "a-b", "/"]) expect(findMatches(`x${query}x`, query, true)).toEqual([{ start: 1, end: 1 + query.length }]);
  });

  it("goes round in both directions", () => {
    const matches = findMatches("ab ab ab", "ab", true);
    expect(selectedMatch(matches, 3, 5)).toBe(1);
    expect([nextMatch(matches, 0, 0, false), nextMatch(matches, 6, 8, false), nextMatch(matches, 7, 7, false)]).toEqual([0, 0, 0]);
    expect([nextMatch(matches, 4, 4, true), nextMatch(matches, 0, 2, true), nextMatch(matches, 0, 0, true)]).toEqual([1, 2, 2]);
    expect(nextMatch([], 0, 0, false)).toBe(-1);
  });

  it("replaces every match with the text as it is", () => {
    expect(replaceMatches("a-a-b", findMatches("a-a-b", "a", true), "$&")).toBe("$&-$&-b");
    expect(replaceMatches("abc", [], "x")).toBe("abc");
  });
});

describe("pastes into a shell", () => {
  it("asks about line breaks, control characters and long text", () => {
    expect(["ls -la", "a\tb"].map(needsPasteCheck)).toEqual([false, false]);
    expect(["ls\n", "a\rb", "\x1b[A", "x".repeat(81)].map(needsPasteCheck)).toEqual([true, true, true, true]);
  });

  it("previews with control characters visible", () => {
    expect(pastePreview("a\r\nb\x03\x1b\x7f")).toBe("a\nb^C^[^?");
    expect(pastePreview(Array.from({ length: 10 }, (_, line) => line).join("\n"))).toBe("0\n1\n2\n3\n4\n5\n6\n7\n... 2 more line(s)");
  });
});

describe("server facts", () => {
  it("knows where Ctrl+C copies", () => {
    expect(["Win32", "Linux x86_64", "MacIntel"].map((name) => ctrlCopies(name))).toEqual([true, true, false]);
  });

  it("names systems and gives their examples", () => {
    expect(platformLabel("win32")).toMatch(/Windows/);
    expect(platformExamples("darwin").packages).not.toEqual(platformExamples("linux").packages);
  });

  it("keeps to providers it knows, preferred ones first", () => {
    const known = knownProviders(["openai", "nonsense", "api"]);
    expect(known).toEqual(["openai", "api"]);
    expect(pickProvider(known, "nonsense", "api")).toBe("api");
    expect(pickProvider(known, "", undefined)).toBe("openai");
    expect(providerLabel("openai")).toMatch(/OpenAI/);
  });

  it("knows the commands that the page keeps to itself", () => {
    expect(["run.workflow name=a", "list.workflows", "run.script path=a"].map(isWorkflowCommand)).toEqual([true, true, false]);
  });
});
