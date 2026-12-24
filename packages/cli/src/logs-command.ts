import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { OpenLogWriter, type OpenLogVerifyResult } from "@openexecution/openlogs";
import type { RuntimeContext } from "@openexecution/runtime";

import { color } from "./render.js";

const USAGE = `Usage: idel logs verify [anchor-file]   check the whole signed audit log (and compare it with a saved head)
       idel logs anchor [file]          save the signed log head, to keep on another disk or machine
       idel logs rotate-key             replace the log signing key
`;

/** The CLI's audit log. `IDEL_LOG_ANCHOR` keeps a copy of its signed head elsewhere. */
export function openCliLog(): OpenLogWriter {
  const anchorPath = process.env["IDEL_LOG_ANCHOR"]?.trim();
  return new OpenLogWriter(anchorPath ? { anchorPath } : {});
}

/** `idel logs <verify|anchor|rotate-key>` — audit-log maintenance. */
export async function runLogsCommand(
  args: string[],
  options: { json: boolean; ctx: RuntimeContext; writer?: OpenLogWriter },
): Promise<number> {
  const [action, file, ...extra] = args;
  if (!action || extra.length > 0 || (action === "rotate-key" && file)) return usage();
  const writer = options.writer ?? openCliLog();
  try {
    switch (action) {
      case "verify":
        return await verify(writer, file, options.json);
      case "anchor":
        return await anchor(writer, file, options.json);
      case "rotate-key":
        return await rotateKey(writer, options);
      default:
        return usage();
    }
  } catch (err) {
    const message = (err as Error)?.message ?? String(err);
    if (options.json) print({ ok: false, error: message });
    else process.stderr.write(color.red(`${message}\n`));
    return 1;
  }
}

function usage(): number {
  process.stderr.write(color.gray(USAGE));
  return 2;
}

async function verify(writer: OpenLogWriter, file: string | undefined, json: boolean): Promise<number> {
  if (file === undefined && (await writer.isUnused())) {
    if (json) print({ ok: true, records: 0, reason: "nothing recorded yet" });
    else process.stdout.write("Nothing has been recorded yet.\n");
    return 0;
  }
  const saved = file === undefined ? undefined : parseAnchor(await readFile(resolve(file), "utf8"));
  const result = await writer.verify(file === undefined ? {} : { anchor: saved });
  if (json) print(result);
  else process.stdout.write(`${describe(result, file)}\n`);
  return result.ok ? 0 : 1;
}

function describe(result: OpenLogVerifyResult, file: string | undefined): string {
  if (!result.ok) return color.red(`Audit log FAILED verification: ${result.error ?? "unknown failure"}`);
  const checked = `${result.records} audit record${result.records === 1 ? "" : "s"} verified`;
  if (!result.anchor) {
    return `${color.green(checked)}\n${color.gray(
      "  Compared with local files only. Someone who can replace all of them could still hide a rollback;\n" +
        "  save the log head elsewhere with `idel logs anchor <file>` to detect that.",
    )}`;
  }
  const where = result.anchor.path ?? file;
  return `${color.green(checked)}\n${color.gray(
    `  Matches the head saved at ${where} (${result.anchor.records} records, ${result.anchor.signedAt}).`,
  )}`;
}

async function anchor(writer: OpenLogWriter, file: string | undefined, json: boolean): Promise<number> {
  const head = await writer.exportAnchor();
  if (file === undefined) {
    print(head);
    return 0;
  }
  const path = resolve(file);
  await stat(dirname(path));
  await writeFile(path, `${JSON.stringify(head, null, 2)}\n`, "utf8");
  if (json) print({ ok: true, path, records: head.recordCount });
  else {
    process.stdout.write(
      `${color.green(`Saved the signed head of ${head.recordCount} records to ${path}`)}\n` +
        color.gray(`  Keep it off this machine, then compare with: idel logs verify ${file}\n`),
    );
  }
  return 0;
}

async function rotateKey(
  writer: OpenLogWriter,
  { ctx, json }: { ctx: RuntimeContext; json: boolean },
): Promise<number> {
  const { previousKid, kid } = await writer.rotateKey({
    timestamp: new Date().toISOString(),
    sessionId: ctx.sessionId,
    user: ctx.user,
    host: ctx.host,
    os: ctx.os,
    cwd: ctx.cwd,
    source: "idel",
    command: "logs.rotate-key",
    ast: { command: "logs.rotate-key", params: {} },
    risk: "MEDIUM",
    riskFindings: [],
    policyDecision: "allow",
    policyReason: "requested by the local operator",
    dryRun: false,
    result: "success",
  });
  if (json) print({ ok: true, previousKid, kid });
  else {
    process.stdout.write(
      `${color.green("The audit log now signs with a new key.")}\n` +
        color.gray(`  Old: ${previousKid} (private key removed)\n  New: ${kid}\n`),
    );
  }
  return 0;
}

function parseAnchor(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
