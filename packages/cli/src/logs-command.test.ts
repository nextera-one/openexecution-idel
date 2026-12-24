import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OpenLogWriter } from "@openexecution/openlogs";
import type { RuntimeContext } from "@openexecution/runtime";

import { parseArgv } from "./argv.js";
import { runLogsCommand } from "./logs-command.js";

const ctx: RuntimeContext = { cwd: "/", user: "test", host: "h", os: "linux", sessionId: "s" };

let dir: string;
let writer: OpenLogWriter;
let output: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "idel-logs-"));
  writer = new OpenLogWriter({ path: join(dir, "log.jsonl"), keyPath: join(dir, "key.json") });
  output = "";
  const capture = (chunk: unknown): boolean => {
    output += String(chunk);
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(capture);
  vi.spyOn(process.stderr, "write").mockImplementation(capture);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

function logs(...args: string[]): Promise<number> {
  output = "";
  return runLogsCommand(args, { json: false, ctx, writer });
}

async function record(): Promise<void> {
  await writer.append({
    timestamp: new Date().toISOString(),
    ...ctx,
    source: "idel",
    command: "read.file",
    ast: { command: "read.file", params: {} },
    risk: "LOW",
    riskFindings: [],
    policyDecision: "allow",
    policyReason: "test",
    dryRun: false,
    result: "success",
  });
}

describe("idel logs", () => {
  it("is parsed as its own mode, leaving list.logs to the registry", () => {
    expect(parseArgv(["logs", "verify", "head.json"])).toMatchObject({
      mode: "logs",
      arguments: ["verify", "head.json"],
    });
    expect(parseArgv(["list.logs"]).mode).toBe("run");
  });

  it("treats a new installation as nothing to verify", async () => {
    expect(await logs("verify")).toBe(0);
    expect(output).toMatch(/Nothing has been recorded yet/);
  });

  it("verifies against a saved head, across a key rotation", async () => {
    const head = join(dir, "head.json");
    await record();
    expect(await logs("anchor", head)).toBe(0);
    expect(await logs("rotate-key")).toBe(0);
    await record();
    expect(await logs("verify", head)).toBe(0);
    expect(output).toMatch(/3 audit records verified[^]*Matches the head saved/);
  });

  it("fails when the saved head does not match", async () => {
    const head = join(dir, "head.json");
    await record();
    await logs("anchor", head);
    const saved = JSON.parse(await readFile(head, "utf8"));
    await writeFile(head, JSON.stringify({ ...saved, recordCount: 9 }));
    expect(await logs("verify", head)).toBe(1);
    expect(output).toMatch(/FAILED verification/);
    await writeFile(head, "not json");
    expect(await logs("verify", head)).toBe(1);
  });

  it("rejects unknown or surplus arguments", async () => {
    expect(await logs()).toBe(2);
    expect(await logs("erase")).toBe(2);
    expect(await logs("rotate-key", "now")).toBe(2);
  });
});
