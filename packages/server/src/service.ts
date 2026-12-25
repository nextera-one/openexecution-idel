import { hostname, userInfo, platform } from "node:os";
import { relative } from "node:path";

import { splitBatch } from "@openexecution/parser";
import { redactString } from "@openexecution/openlogs";
import { complete, type Runtime, type Suggestion } from "@openexecution/runtime";
import type {
  AdapterArgSpec,
  AdapterName,
  AdapterSpec,
  CommandDef,
  CommandOrigin,
  ExecutionOutcome,
  OpenLogRecord,
  ParamValue,
  PolicyDecision,
  RiskLevel,
  RuntimeContext,
  RuntimeOutcome,
  RuntimePreview,
} from "@openexecution/types";

import {
  canonicalWorkspaceRoot,
  resolveWorkspaceCwd,
  resolveWorkspaceFile,
} from "./workspace-path.js";

/**
 * Transport-agnostic service layer over the OpenExecution Runtime.
 *
 * The HTTP layer (server.ts) is a thin shell around this. Keeping the logic here
 * means the whole API surface is unit-testable without binding a socket, and a
 * future transport (the Electron in-process host, an agent SDK) can reuse it.
 *
 * Every command still flows through `runtime.run`, so the safety → policy →
 * OpenLogs pipeline is identical to the CLI. The server never re-implements any
 * of that; it only adapts request/response shapes.
 */

export interface ServiceOptions {
  runtime: Runtime;
  /**
   * Base directory the terminal operates in. The web/desktop terminal has no
   * inherited shell cwd, so the server owns one. `change.path` (a runtime command)
   * does not mutate this — the front-end passes an explicit cwd per request when
   * it wants to scope completion/execution to a directory.
   */
  cwd?: string;
  /** Logical environment for policy matching, e.g. "production". */
  environment?: string;
  /** Disallow native `!` passthrough (recommended for a hosted/web terminal). */
  noNative?: boolean;
}

/** A run request from a client. Mirrors the CLI's flag surface. */
export interface RunRequest {
  /** The IDEL command line, e.g. `remove.folder name=dist recursive=true`. */
  command: string;
  /** Treat `command` as a native shell line (prefix with `! `). */
  native?: boolean;
  /** Force a dry-run regardless of policy. */
  dryRun?: boolean;
  /** Per-request working directory override. Defaults to the service cwd. */
  cwd?: string;
  /**
   * Resolution for an `approval_required` command. When omitted, an
   * approval_required outcome is returned to the client unexecuted; the client
   * re-submits with `approve: true` to proceed (or `false` to record a refusal).
   */
  approve?: boolean;
  /**
   * Logged command origin and policy source. Transport hosts must derive this
   * value rather than trusting client input. The agent layer passes `"agent"`
   * so AI-proposed commands are governed and audited as agent work.
   */
  origin?: CommandOrigin;
}

export interface BatchRunResult {
  batch: true;
  commands: string[];
  outcomes: RuntimeOutcome[];
  /** 1-based step number where execution stopped, omitted when every step ran. */
  stoppedAt?: number;
  ok: boolean;
}

export interface CompleteRequest {
  /** The partial command line being typed. */
  input: string;
  /** Directory to resolve `path=` value completions against. */
  cwd?: string;
}

/** What is typed so far, to suggest what comes next. */
export interface SuggestRequest {
  line?: string;
  cwd?: string;
  limit?: number;
}

/** Everything an AI provider is given to predict the next command. */
export interface AiSuggestContext {
  platform: string;
  /** Recent commands with their outcome, oldest first. Already secret-redacted; never output or folders. */
  recent: { command: string; succeeded: boolean }[];
  /** The unfinished line, or empty. */
  typed: string;
}

/** Returns raw proposals; {@link TerminalService.suggestWithAi} decides which are fit to show. */
export type AiSuggester = (context: AiSuggestContext) => Promise<string[]>;

/** A non-executing command preview request for live UI risk indicators. */
export interface PreviewRequest {
  /** The IDEL command line, e.g. `remove.folder name=dist recursive=true`. */
  command: string;
  /** Treat `command` as a native shell line (prefix with `! `). */
  native?: boolean;
  /** Per-request working directory override. Defaults to the service cwd. */
  cwd?: string;
  /** Command origin for policy/source matching. */
  origin?: CommandOrigin;
}

export interface BatchPreviewResult {
  batch: true;
  commands: string[];
  previews: RuntimePreview[];
  risk: RuntimePreview["risk"];
  decision: PolicyDecision;
}

export interface EditorOpenRequest {
  /** File path to load into the browser editor. */
  file?: string;
  /** Directory to resolve relative file paths against. */
  cwd?: string;
}

export interface EditorSaveRequest {
  /** File path to overwrite with `content`. */
  file?: string;
  /** Full text content to save. */
  content?: string;
  /** Directory to resolve relative file paths against. */
  cwd?: string;
}

export interface EditorOpenResponse {
  file: string;
  content: string;
  language: string;
  outcome: RuntimeOutcome;
}

export interface RegistryEntry {
  id: string;
  summary: string;
  category: string;
  risk: CommandDef["riskDefault"];
  source: CommandDef["source"];
  params: { name: string; type: string; required: boolean; description?: string; enum?: string[] }[];
  examples: string[];
  adapters: RegistryAdapterEntry[];
}

export interface RegistryAdapterEntry {
  name: AdapterName;
  command: string;
  args: AdapterArgSpec[];
  pattern: string;
  semanticNotes?: string;
}

export class TerminalService {
  private readonly runtime: Runtime;
  private readonly baseCwd: string;
  private readonly environment: string | undefined;
  private readonly noNative: boolean;
  private nativeAuditFailures = 0;
  /** Events on their way to the log. */
  private readonly nativeAudits = new Set<Promise<void>>();

  get nativeAuditStatus(): { degraded: boolean; failures: number } {
    return { degraded: this.nativeAuditFailures > 0, failures: this.nativeAuditFailures };
  }

  constructor(opts: ServiceOptions) {
    this.runtime = opts.runtime;
    this.baseCwd = canonicalWorkspaceRoot(opts.cwd ?? process.cwd());
    this.environment = opts.environment;
    this.noNative = opts.noNative ?? false;
  }

  /** Run one command through the full runtime pipeline. */
  async run(req: RunRequest): Promise<RuntimeOutcome> {
    if (req.native && this.noNative) {
      // Mirror the runtime's own noNative stance but fail fast with a clear
      // message rather than letting an unparsed `!` line reach the pipeline.
      throw new ServiceError(
        "native passthrough is disabled on this server",
        403,
      );
    }
    const cwd = req.cwd ?? this.baseCwd;
    const ctx = this.makeContext(cwd, req.dryRun ?? false, req.approve, req.origin);
    const line = req.native ? `! ${req.command}` : req.command;
    return await this.runtime.run(line, ctx);
  }

  /** Split a user line into batch steps using IDEL's top-level `&&` syntax. */
  batchCommands(command: string): string[] {
    try {
      return splitBatch(command);
    } catch (err) {
      throw new ServiceError((err as Error)?.message ?? String(err), 400);
    }
  }

  /** Run a top-level `&&` batch sequentially, stopping after the first non-success. */
  async runBatch(req: RunRequest): Promise<BatchRunResult> {
    if (req.native) {
      const outcome = await this.run(req);
      return {
        batch: true,
        commands: [req.command],
        outcomes: [outcome],
        ok: batchStepSucceeded(outcome, req.dryRun === true),
        ...(batchStepSucceeded(outcome, req.dryRun === true) ? {} : { stoppedAt: 1 }),
      };
    }

    const commands = this.batchCommands(req.command);
    const outcomes: RuntimeOutcome[] = [];
    for (let i = 0; i < commands.length; i++) {
      const outcome = await this.run({ ...req, command: commands[i]!, native: false });
      outcomes.push(outcome);
      if (!batchStepSucceeded(outcome, req.dryRun === true)) {
        return { batch: true, commands, outcomes, stoppedAt: i + 1, ok: false };
      }
    }
    return { batch: true, commands, outcomes, ok: true };
  }

  /** Preview risk/policy/translation without executing or appending OpenLogs. */
  async preview(req: PreviewRequest): Promise<RuntimePreview | BatchPreviewResult> {
    const commands = req.native ? [req.command] : this.batchCommands(req.command ?? "");
    if (!req.native && commands.length > 1) {
      const previews: RuntimePreview[] = [];
      for (const command of commands) {
        previews.push(await this.previewOne({ ...req, command, native: false }));
      }
      return {
        batch: true,
        commands,
        previews,
        risk: highestPreviewRisk(previews),
        decision: mostRestrictiveDecision(previews),
      };
    }
    return this.previewOne(req);
  }

  /** Registry-driven completion for the current input. */
  complete(req: CompleteRequest): string[] {
    const cwd = this.workspaceCwd(req.cwd);
    return complete(req.input, this.runtime.reg, cwd, this.baseCwd);
  }

  /** Offline suggestions from the person's own history. Nothing runs. */
  async suggest(req: SuggestRequest): Promise<Suggestion[]> {
    const limit = Math.min(Math.max(Math.trunc(Number(req.limit ?? 5)) || 5, 1), 20);
    return this.runtime.suggest({ line: String(req.line ?? ""), cwd: this.workspaceCwd(req.cwd), limit });
  }

  /**
   * Ask an AI provider for the next command. The model sees recent commands and
   * nothing else. Only known, valid commands of low or medium risk come back,
   * as text for the person to accept.
   */
  async suggestWithAi(ask: AiSuggester, req: SuggestRequest = {}): Promise<string[]> {
    const typed = String(req.line ?? "").trimStart();
    const cwd = this.workspaceCwd(req.cwd);
    const history = await this.runtime.history();
    const proposals = await ask({
      platform: platform(),
      recent: history.slice(-20).map(({ command, succeeded }) => ({ command, succeeded })),
      typed: redactString(typed),
    });
    const fit: string[] = [];
    for (const proposal of proposals) {
      const command = proposal.trim();
      if (fit.length === 3) break;
      if (!command || command.length > 300 || /[\r\n]/u.test(command) || /^[!?]/u.test(command)) continue;
      if (!command.startsWith(typed) || command === typed || fit.includes(command)) continue;
      if (await this.isFitToSuggest(command, cwd)) fit.push(command);
    }
    return fit;
  }

  private async isFitToSuggest(command: string, cwd: string): Promise<boolean> {
    try {
      const steps = splitBatch(command);
      if (steps.length !== 1) return false;
      const { risk, decision } = await this.previewOne({ command, cwd });
      return (risk.level === "LOW" || risk.level === "MEDIUM") &&
        (decision.action === "allow" || decision.action === "warn");
    } catch {
      return false;
    }
  }

  /** Load a file for the browser editor via the audited runtime read path. */
  async openEditor(req: EditorOpenRequest): Promise<EditorOpenResponse> {
    const file = normalizeEditorFile(req.file);
    const cwd = this.workspaceCwd(req.cwd);
    const target = this.workspaceFile(cwd, file, "open");
    const outcome = await this.run({
      command: `read.file name=${quoteParamValue(relative(this.baseCwd, target))}`,
      cwd: this.baseCwd,
      origin: "api",
    });
    if (outcome.record.result !== "success") {
      throw new ServiceError(
        outcome.result?.stderr?.trim() || `could not open editor file: ${file}`,
        400,
      );
    }
    return {
      file,
      content: outcome.result?.stdout ?? "",
      language: languageForPath(file),
      outcome,
    };
  }

  /** Save a browser-editor buffer through the audited runtime write path. */
  async saveEditor(req: EditorSaveRequest): Promise<RuntimeOutcome> {
    const file = normalizeEditorFile(req.file);
    const content = req.content ?? "";
    const cwd = this.workspaceCwd(req.cwd);
    const target = this.workspaceFile(cwd, file, "save");
    return await this.run({
      command: `write.file name=${quoteParamValue(relative(this.baseCwd, target))} content=${quoteParamValue(content)}`,
      cwd: this.baseCwd,
      origin: "api",
    });
  }

  /** Full command catalog, shaped for a UI command palette. */
  registry(): RegistryEntry[] {
    return this.runtime.reg.list().map((def) => this.toEntry(def));
  }

  /** Per-command detail: the winning definition plus shadowed layers. */
  explain(commandId: string): {
    resolved: RegistryEntry | null;
    shadowed: { source: string; version: string }[];
  } {
    const view = this.runtime.reg.explain(commandId);
    return {
      resolved: view.resolved ? this.toEntry(view.resolved.def) : null,
      shadowed: view.resolved?.shadowed ?? [],
    };
  }

  /** Recent OpenLogs audit records (already redacted by the writer on read). */
  async logs(limit = 50): Promise<OpenLogRecord[]> {
    const writer = this.runtime.logWriter;
    if (!writer) return [];
    return await writer.read(limit);
  }

  /** Verify the signed OpenLogs chain. */
  async verifyLogs(): Promise<unknown> {
    const writer = this.runtime.logWriter;
    if (!writer) return { ok: true, records: 0, reason: "no log writer" };
    if (await writer.isUnused()) return { ok: true, records: 0, reason: "nothing recorded yet" };
    return await writer.verify();
  }

  private async previewOne(req: PreviewRequest): Promise<RuntimePreview> {
    const cwd = req.cwd ?? this.baseCwd;
    const ctx = this.makeContext(cwd, true, undefined, req.origin);
    const line = req.native ? `! ${req.command}` : req.command;
    return await this.runtime.preview(line, ctx);
  }

  /** Record native terminal lifecycle events that bypass the IDEL command parser. */
  async auditNativeTerminal(
    command: "native.terminal.start" | "native.terminal.close" | "native.terminal.signal" | "native.terminal.exit",
    params: Record<string, ParamValue>,
    opts: { result?: ExecutionOutcome; risk?: RiskLevel; exitCode?: number } = {},
  ): Promise<void> {
    const writer = this.runtime.logWriter;
    if (!writer) return;
    const ui = safeUserInfo();
    const cwd = typeof params["cwd"] === "string" ? params["cwd"] : this.baseCwd;
    const record: OpenLogRecord = {
      timestamp: new Date().toISOString(),
      sessionId: `srv_${process.pid}`,
      user: ui.username,
      host: hostname(),
      os: platform(),
      cwd,
      source: "api",
      command,
      ast: { command, params },
      risk: opts.risk ?? "HIGH",
      riskFindings: [
        {
          code: "native-terminal",
          level: opts.risk ?? "HIGH",
          message:
            "Native terminal session bypasses IDEL command parsing; lifecycle event audited.",
        },
      ],
      policyDecision: "allow",
      policyReason: "native terminal explicitly enabled on this server",
      dryRun: false,
      ...(opts.exitCode !== undefined ? { exitCode: opts.exitCode } : {}),
      result: opts.result ?? "success",
    };
    const written = writer.append(record).then(
      () => undefined,
      (err: unknown) => {
        this.nativeAuditFailures++;
        const detail = (err as Error)?.message ?? String(err);
        process.stderr.write(
          `openlogs: failed to record native terminal event — audit trail may be incomplete (${detail})\n`,
        );
      },
    );
    this.nativeAudits.add(written);
    await written;
    this.nativeAudits.delete(written);
  }

  /** Resolves once every native terminal event so far is in the log. */
  async nativeAuditsWritten(): Promise<void> {
    await Promise.all(this.nativeAudits);
  }

  private makeContext(
    cwd: string,
    dryRun: boolean,
    approve: boolean | undefined,
    origin: CommandOrigin | undefined,
  ): RuntimeContext {
    const ui = safeUserInfo();
    return {
      cwd,
      user: ui.username,
      host: hostname(),
      os: platform(),
      sessionId: origin === "agent" ? `agent_${process.pid}` : `srv_${process.pid}`,
      environment: this.environment,
      // When the client has not yet decided on an approval, run in CI mode so an
      // approval_required command fails closed (is returned, not executed)
      // instead of blocking on a prompt the HTTP layer cannot answer inline.
      ci: approve === undefined ? true : false,
      approval: approve,
      dryRun,
      noNative: this.noNative,
      origin,
    };
  }

  private workspaceCwd(requested: string | undefined): string {
    try {
      return resolveWorkspaceCwd(this.baseCwd, requested);
    } catch (err) {
      throw new ServiceError((err as Error)?.message ?? "invalid workspace cwd", 403);
    }
  }

  private workspaceFile(cwd: string, file: string, mode: "open" | "save"): string {
    try {
      return resolveWorkspaceFile(this.baseCwd, cwd, file, mode);
    } catch (err) {
      throw new ServiceError((err as Error)?.message ?? "invalid editor file", 403);
    }
  }

  private toEntry(def: CommandDef): RegistryEntry {
    return {
      id: def.id,
      summary: def.summary,
      category: def.category,
      risk: def.riskDefault,
      source: def.source,
      params: Object.entries(def.params).map(([name, schema]) => ({
        name,
        type: schema.type,
        required: schema.required ?? false,
        ...(schema.description ? { description: schema.description } : {}),
        ...(schema.enum ? { enum: schema.enum.map(String) } : {}),
      })),
      examples: def.examples ?? [],
      adapters: Object.entries(def.adapters).map(([name, spec]) =>
        toAdapterEntry(name as AdapterName, spec),
      ),
    };
  }
}

function toAdapterEntry(name: AdapterName, spec: AdapterSpec): RegistryAdapterEntry {
  return {
    name,
    command: spec.command,
    args: spec.args,
    pattern: renderAdapterPattern(spec),
    ...(spec.semanticNotes ? { semanticNotes: spec.semanticNotes } : {}),
  };
}

function renderAdapterPattern(spec: AdapterSpec): string {
  const parts = [spec.command];
  for (const arg of spec.args) {
    switch (arg.kind) {
      case "flag":
        parts.push(`[${arg.flag}]`);
        break;
      case "option":
        parts.push(`[${arg.flag} <${arg.param}>]`);
        break;
      case "value":
        parts.push(`<${arg.param}>`);
        break;
      case "literal":
        parts.push(arg.value);
        break;
      default: {
        const _never: never = arg;
        void _never;
      }
    }
  }
  return parts.join(" ");
}

export function batchStepSucceeded(outcome: RuntimeOutcome, explicitDryRun = false): boolean {
  return outcome.record.result === "success" || (explicitDryRun && outcome.record.result === "dry_run");
}

const RISK_RANK: Record<RiskLevel, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  CRITICAL: 3,
};

const DECISION_RANK: Record<PolicyDecision["action"], number> = {
  allow: 0,
  warn: 1,
  require_dry_run: 2,
  approval_required: 3,
  block: 4,
};

function highestPreviewRisk(previews: RuntimePreview[]): RuntimePreview["risk"] {
  const highest = previews.reduce<RuntimePreview | undefined>((current, next) => {
    if (!current) return next;
    return RISK_RANK[next.risk.level] > RISK_RANK[current.risk.level] ? next : current;
  }, undefined);
  if (!highest) {
    return { phase: "ast", level: "LOW", findings: [] };
  }
  const affectedPathsEstimate = previews.reduce<number | undefined>((current, next) => {
    const estimate = next.risk.affectedPathsEstimate;
    if (estimate === undefined) return current;
    return current === undefined ? estimate : Math.max(current, estimate);
  }, undefined);
  return {
    ...highest.risk,
    findings: previews.flatMap((preview) => preview.risk.findings),
    ...(affectedPathsEstimate !== undefined ? { affectedPathsEstimate } : {}),
  };
}

function mostRestrictiveDecision(previews: RuntimePreview[]): PolicyDecision {
  const highest = previews.reduce<RuntimePreview | undefined>((current, next) => {
    if (!current) return next;
    return DECISION_RANK[next.decision.action] > DECISION_RANK[current.decision.action] ? next : current;
  }, undefined);
  return highest?.decision ?? { action: "allow", matchedRule: -1, reason: "empty batch" };
}

/** An error carrying an HTTP status for the transport layer to surface. */
export class ServiceError extends Error {
  override readonly name = "ServiceError";
  constructor(
    message: string,
    readonly status: number = 400,
  ) {
    super(message);
  }
}

function safeUserInfo(): { username: string } {
  try {
    return { username: userInfo().username };
  } catch {
    return { username: "unknown" };
  }
}

function normalizeEditorFile(file: string | undefined): string {
  if (!file || !file.trim()) {
    throw new ServiceError("editor file is required", 400);
  }
  return file.trim();
}

function quoteParamValue(value: string): string {
  if (!/[\s"'\\]/.test(value)) return value;
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function languageForPath(file: string): string {
  const lower = file.toLowerCase();
  if (lower.endsWith(".json") || lower.endsWith(".jsonl")) return "json";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "javascript";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh")) return "shell";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
  return "text";
}
