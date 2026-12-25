import { mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { OpenLogWriter } from "@openexecution/openlogs";
import { parse } from "@openexecution/parser";
import { Registry } from "@openexecution/registry";
import type { OpenLogRecord } from "@openexecution/types";

import { Runtime } from "./runtime.js";
import { expandShorthand } from "./shorthand.js";
import { pastCommands, suggest, type SuggestOptions } from "./suggest.js";

const NOW = Date.parse("2026-01-01T12:00:00Z");
let registry: Registry;
beforeAll(async () => {
  registry = await Registry.loadCore();
});

/** Audit records for these lines, one minute apart, ending now. */
function records(lines: readonly string[], extra: Partial<OpenLogRecord> = {}): OpenLogRecord[] {
  return lines.map((line, index) => {
    const native = line.startsWith("!");
    const ast = native ? undefined : parse(line, { cwd: "/w", source: "idel" });
    const command = ast && "params" in ast ? ast.command : line.slice(1).trim();
    return {
      timestamp: new Date(NOW - (lines.length - index) * 60_000).toISOString(),
      sessionId: "s", user: "u", host: "h", os: "linux", cwd: "/w",
      source: native ? "native" : "idel",
      command,
      ast: { command, params: ast && "params" in ast ? ast.params : {} },
      risk: registry.resolve(command)?.def.riskDefault ?? "HIGH",
      riskFindings: [], policyDecision: "allow", policyReason: "", dryRun: false,
      result: "success",
      ...extra,
    };
  });
}

function next(lines: readonly string[], options: SuggestOptions = {}): string[] {
  return suggest(pastCommands(records(lines), registry), registry, { now: NOW, cwd: "/w", ...options })
    .map(({ command }) => command);
}

describe("predicting the next command", () => {
  it("offers what usually follows the last command", () => {
    const habit = ["write.file name=a.txt content=x", "read.file name=a.txt", "list.logs"];
    expect(next([...habit, ...habit, "write.file name=a.txt content=x"])[0]).toBe("read.file name=a.txt");
  });

  it("carries a new target over from the last command", () => {
    const history = [
      "create.folder name=a", "create.file name=a/index.md",
      "create.folder name=b", "create.file name=b/index.md",
      "create.folder name=c",
    ];
    const [best] = suggest(pastCommands(records(history), registry), registry, { now: NOW, cwd: "/w" });
    expect(best).toEqual({ command: "create.file name=c/index.md", reason: "next", times: 2, confident: true });
    // The folder name is new every time, so only the constant part is offered.
    expect(next([...history, "create.file name=c/index.md"])[0]).toBe("create.folder name=");
  });

  it("uses the step before && as context", () => {
    const habit = ["create.folder name=a", "list.folder path=a"];
    expect(next([...habit, ...habit, "show.path"], { line: "create.folder name=z && " })[0])
      .toBe("create.folder name=z && list.folder path=z");
  });

  it("ignores steps from another sitting, failures, AI commands, and secrets", () => {
    const [first, second] = records(["show.path", "list.logs"]);
    const dayBefore = { ...first!, timestamp: new Date(NOW - 86_400_000).toISOString() };
    expect(suggest(pastCommands([dayBefore, second!, first!], registry), registry, { now: NOW })).toEqual([]);
    for (const extra of [{ result: "failed" }, { source: "agent" }] as const) {
      expect(pastCommands(records(["read.file name=a", "list.logs"], extra), registry).filter((c) => c.succeeded)).toEqual([]);
    }
    expect(pastCommands(records(["set.env name=API_KEY value=***REDACTED***"]), registry)).toEqual([]);
  });

  it("never predicts a destructive command, with an old or a new target", () => {
    const habit = (name: string) => [`list.folder path=${name}`, `remove.folder name=${name} recursive=true`];
    const history = [...habit("a"), ...habit("b"), ...habit("a"), "list.folder path=a"];
    expect(next(history).join()).not.toContain("remove");
    expect(next([...history, "list.folder path=src"]).join()).not.toContain("remove");
    expect(next(history, { line: "rem" }).join()).not.toContain("name=");
    expect(next(history, { line: "remove.folder " })[0]).toBe("remove.folder name=a recursive=true");

    const native = ["! npm test", "! rm -rf build", "! npm test", "! rm -rf build", "! npm test"];
    expect(next(native)).toEqual([]);
    expect(next(["! npm run build", "! npm test", "! npm run build", "! npm test", "! npm run build"])).toEqual(["! npm test"]);
  });

  it("completes what is typed from history, recent and local first", () => {
    const older = records(["read.file name=old.txt", "read.file name=old.txt"]);
    const elsewhere = records(["read.file name=there.txt"], { cwd: "/other" });
    const here = records(["read.file name=here.txt"]);
    const past = pastCommands([...older.map((r) => ({ ...r, timestamp: "2025-01-01T00:00:00Z" })), ...elsewhere, ...here], registry);
    expect(suggest(past, registry, { line: "read.file ", cwd: "/w", now: NOW }).map((s) => s.command)).toEqual([
      "read.file name=here.txt", "read.file name=there.txt", "read.file name=old.txt",
    ]);
  });
});

describe("shorthand", () => {
  it.each([
    ["touch a.txt", "create.file name=a.txt"],
    ["cr.fi a.txt", "create.file name=a.txt"],
    ["mv a.txt b.txt", "move.file from=a.txt to=b.txt"],
    ['mkdir "my docs"', 'create.folder name="my docs"'],
    ["rmdir dist recursive", "remove.folder name=dist recursive=true"],
    ["ls src", "list.folder path=src"],
    ["pwd", "show.path"],
    ["show.path && touch a.txt", "show.path && create.file name=a.txt"],
  ])("%s", (typed, full) => {
    expect(expandShorthand(typed, registry)).toBe(full);
  });

  it.each([
    ["cf a.txt", "copy.file or create.file"],
    ["touch a b", "more values than the command takes"],
    ["rm -rf dist", "shell flags"],
    ["create.file na", "a parameter name being typed"],
    ["create.file name=a.txt", "already complete"],
    ["! touch a.txt", "native passthrough"],
    ["nonsense a.txt", "unknown"],
  ])("leaves `%s` alone: %s", (typed) => {
    expect(expandShorthand(typed, registry)).toBeUndefined();
  });

  it("settles an ambiguous abbreviation by what the person uses", () => {
    expect(expandShorthand("cf a.txt", registry, ["list.logs", "create.file"])).toBe("create.file name=a.txt");
  });
});

it("learns from the audit log across sessions", async () => {
  // Not the temp folder: on macOS writes there are HIGH risk and only dry-run.
  const root = await mkdtemp(join(homedir(), "idel-suggest-"));
  try {
    const runtime = async () => new Runtime({
      registry,
      logWriter: new OpenLogWriter({ path: join(root, "log.jsonl"), keyPath: join(root, "key.json") }),
    });
    const ctx = { cwd: root, user: "u", host: "h", os: "linux", sessionId: "s", dryRun: false };
    expect(await (await runtime()).suggest()).toEqual([]);
    const first = await runtime();
    for (const name of ["a", "b"]) {
      await first.run(`create.folder name=${name}`, ctx);
      await first.run(`create.file name=${name}/x.md`, ctx);
    }
    const second = await runtime();
    await second.run("create.folder name=c", ctx);
    expect((await second.suggest({ cwd: root }))[0]).toEqual({ command: "create.file name=c/x.md", reason: "next", times: 2, confident: true });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
