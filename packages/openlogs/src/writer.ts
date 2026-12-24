/**
 * OpenLogWriter — the append-only, signed, hash-chained audit trail (spec §23).
 *
 * Each command becomes an **OpenLogs v2 record**: the redacted audit data is
 * wrapped in a TPS-stamped entry, SHA-256-linked to the previous record, and
 * Ed25519-signed with the machine's OpenLogs key. The file is JSONL, one signed
 * record per line. An independently loaded public trust configuration and a
 * durable signed checkpoint bind the expected kid, record count, chain head,
 * and a digest of the verified bytes, allowing verification to reject
 * corruption and local rollback without re-checking every signature per command
 * (see continuity.ts). {@link OpenLogWriter.verify} always checks everything.
 *
 * This replaces the earlier plain-JSONL writer. The public API (`append`,
 * `read`, `path`) is unchanged so the runtime and CLI are unaffected; what
 * changed is that records are now locally verifiable, not merely append-only.
 * This remains explicitly local-development assurance: there is no HSM or
 * transparency log, and a principal that can replace every local evidence file
 * together is only detectable when `anchorPath` keeps a copy of the head
 * somewhere that principal cannot write.
 *
 * Redaction runs *before* the entry is built and signed, so secrets never enter
 * the signed payload. Because the payload is immutable once signed, getting the
 * redaction order right matters more here than it did for plain JSONL.
 */

import {
  mkdir,
  readFile,
  open,
  unlink,
  rename,
  stat,
} from "node:fs/promises";
import { dirname, join, isAbsolute } from "node:path";
import { homedir, hostname } from "node:os";
import { createHash, randomBytes, type Hash } from "node:crypto";

import {
  computeV2RecordHash,
  createV2Record,
  signV2Record,
  verifyV2Chain,
  type OpenLogsV2Record,
  type OpenLogsTrustedKey,
  type VerifyResult,
} from "@nextera.one/openlogs-sdk";
import { TPS } from "@nextera.one/tps-standard";

import type { OpenLogRecord } from "@openexecution/types";

import {
  KEY_ROTATION_EVENT,
  checkAnchor,
  checkContinuity,
  isContinuityState,
  isSignedLogHead,
  isTrusted,
  signLogHead,
  trustDigest,
  verifyLogHeadSignature,
  type OpenLogAnchorCheck,
  type OpenLogContinuityCheck,
  type OpenLogContinuityState,
  type SignedLogHead,
} from "./continuity.js";
import { isTransientFileContention, retryFileContention } from "./fs-retry.js";
import { redact } from "./redact.js";
import {
  loadOrCreateKeypair,
  pendingKeyPath,
  promotePendingKey,
  resolveKeyPath,
  type OpenLogKeypair,
} from "./keys.js";

/** Default log location: `~/.idel/logs/openlogs.jsonl`. */
const DEFAULT_REL_PATH = ".idel/logs/openlogs.jsonl";
const DEFAULT_TRUST_REL_PATH = ".idel/keys/openlogs.trust.json";

/** Number of records `read()` returns when no limit is given. */
const DEFAULT_READ_LIMIT = 50;

export interface OpenLogWriterOptions {
  /**
   * Override the log file path. `~` is expanded to the user's home directory.
   * Relative paths are resolved against home as well, matching the default.
   */
  path?: string;
  /** Override the signing-key path (defaults to `~/.idel/keys/...`). */
  keyPath?: string;
  /**
   * Verifier trust roots supplied independently of the signing private key.
   * When present, these are authoritative and `trustPath` is not read or
   * created. Supplying a key here does not imply external anchoring.
   */
  trustedKeys?: readonly OpenLogsTrustedKey[];
  /**
   * Public verifier trust configuration. Defaults beside the local signing
   * key, but is a separate file that never contains private key material.
   */
  trustPath?: string;
  /**
   * Permit first-use creation of a self-pinned public trust file for local
   * development. Disable this in deployments that require pre-provisioned
   * verifier trust. Defaults to true for CLI compatibility.
   */
  allowLocalDevelopmentTrustBootstrap?: boolean;
  /** Durable rollback checkpoint. Defaults to `${path}.continuity.json`. */
  continuityPath?: string;
  /**
   * Keep a copy of the signed log head here after every append. Point it at
   * storage outside this machine's control (another disk, a synced folder) to
   * detect a rollback of all local evidence at once. Its folder must already
   * exist: creating it would silently replace an unmounted drive.
   */
  anchorPath?: string;
  /** Called when the anchor copy cannot be written. Defaults to a stderr warning. */
  onAnchorFailure?: (message: string) => void;
  /**
   * Explicitly adopt an already populated, valid local-development chain when
   * no continuity checkpoint exists. Disabled by default because automatic
   * adoption would make deletion/reset indistinguishable from migration.
   */
  allowUnanchoredLegacyAdoption?: boolean;
  /** Internal/test tuning for cross-process lock acquisition. */
  lockWaitMs?: number;
  /** Internal/test tuning for reclaiming locks whose owner process is gone. */
  lockStaleMs?: number;
}

export interface OpenLogVerifyResult extends VerifyResult {
  continuity: OpenLogContinuityCheck;
  /** Present when an external copy of the head was available to compare with. */
  anchor?: OpenLogAnchorCheck;
  assurance: {
    signing: "local-development";
    externalAnchoring: boolean;
    trustSource: "explicit-verifier-configuration" | "local-development-trust-file";
  };
}

interface StoredTrustConfiguration {
  version: 1;
  assurance: "local-development-self-pinned-not-externally-anchored";
  trustedKeys: OpenLogsTrustedKey[];
}

interface ParsedLog {
  records: OpenLogsV2Record[];
  error?: string;
  index?: number;
}

/** The verified end of the log, ready to be extended. */
interface VerifiedHead {
  recordCount: number;
  chainHead: string | null;
  bytes: number;
  /** Running SHA-256 over the verified bytes. */
  digest: Hash;
  endsWithNewline: boolean;
  hashAt: (index: number) => string | undefined;
}

interface AppendState {
  head: VerifiedHead;
  keypair: OpenLogKeypair;
  trustedKeys: OpenLogsTrustedKey[];
}

function resolveLogPath(input?: string): string {
  const home = homedir();
  if (!input) return join(home, DEFAULT_REL_PATH);
  if (input === "~") return home;
  if (input.startsWith("~/")) return join(home, input.slice(2));
  if (isAbsolute(input)) return input;
  return join(home, input);
}

function resolveHomePath(input: string): string {
  const home = homedir();
  if (input === "~") return home;
  if (input.startsWith("~/")) return join(home, input.slice(2));
  if (isAbsolute(input)) return input;
  return join(home, input);
}

/**
 * Build the `actor` for a record. OpenLogs v2 requires an actor; we use the
 * record's `user`, namespaced so it reads as an identity (`user:alice`) rather
 * than a bare string. The same actor must be declared trusted to verify trust.
 */
function actorOf(record: OpenLogRecord): string {
  const user = record.user?.trim() || "local-user";
  return user.includes(":") ? user : `user:${user}`;
}

/**
 * Convert the record's ISO timestamp into a TPS time string (no location — a
 * local CLI has no meaningful coordinate, and TPS time-only strings are valid).
 * Falls back to "now" only if the timestamp is unparseable.
 */
function tpsOf(record: OpenLogRecord): string {
  const d = new Date(record.timestamp);
  const when = Number.isNaN(d.getTime()) ? new Date() : d;
  return TPS.fromDate(when, "greg");
}

/** Keep the SDK event identifier semantic while retaining the exact command in data. */
function eventOf(record: OpenLogRecord): string {
  return /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/i.test(record.command)
    ? record.command
    : record.source === "native"
      ? "native.command"
      : "idel.command";
}

/**
 * Bridge an {@link OpenLogRecord} into the SDK's structurally-typed envelope
 * `data` slot. The SDK types `data` as an open `Record<string, unknown>`; our
 * record is a closed interface of JSON-safe scalars, so it satisfies that shape
 * but TypeScript can't prove the structural relation across the package
 * boundary. This single localized cast documents the invariant — "a redacted
 * audit record is valid envelope data" — instead of scattering `as unknown as`
 * at call sites.
 */
function toEnvelopeData(record: OpenLogRecord): Record<string, unknown> {
  return record as unknown as Record<string, unknown>;
}

/**
 * Inverse of {@link toEnvelopeData}: unwrap envelope `data` back to an
 * {@link OpenLogRecord}. Defensive — returns null for anything that isn't a
 * record-shaped object (a malformed or non-audit payload), so a single bad line
 * never produces a half-typed record downstream.
 */
function fromEnvelopeData(data: unknown): OpenLogRecord | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  // A real audit record always has these required string fields; use them as a
  // cheap shape gate before trusting the cast.
  if (typeof d["command"] !== "string" || typeof d["result"] !== "string") {
    return null;
  }
  return d as unknown as OpenLogRecord;
}

export class OpenLogWriter {
  /** Absolute, fully-resolved path to the JSONL log file. */
  readonly path: string;

  private readonly keyPath?: string;
  private readonly trustPath: string;
  private readonly continuityPath: string;
  private readonly anchorPath?: string;
  private readonly onAnchorFailure: (message: string) => void;
  private readonly configuredTrustedKeys?: readonly OpenLogsTrustedKey[];
  private readonly allowLocalDevelopmentTrustBootstrap: boolean;
  private readonly allowUnanchoredLegacyAdoption: boolean;
  private readonly lockWaitMs: number;
  private readonly lockStaleMs: number;

  /** Guards directory creation so we only `mkdir` once per writer instance. */
  private dirEnsured = false;

  /** Serializes appends inside this process; the lock file handles other processes. */
  private appendQueue: Promise<void> = Promise.resolve();

  constructor(options: OpenLogWriterOptions = {}) {
    this.path = resolveLogPath(options.path);
    this.keyPath = options.keyPath;
    this.trustPath = options.trustPath
      ? resolveHomePath(options.trustPath)
      : options.keyPath
        ? `${resolveHomePath(options.keyPath)}.trust.json`
        : join(homedir(), DEFAULT_TRUST_REL_PATH);
    this.continuityPath = options.continuityPath
      ? resolveHomePath(options.continuityPath)
      : `${this.path}.continuity.json`;
    this.anchorPath = options.anchorPath ? resolveHomePath(options.anchorPath) : undefined;
    this.onAnchorFailure =
      options.onAnchorFailure ?? ((message) => void process.stderr.write(`openlogs: ${message}\n`));
    this.configuredTrustedKeys = options.trustedKeys
      ? options.trustedKeys.map((key) => ({ ...key }))
      : undefined;
    this.allowLocalDevelopmentTrustBootstrap =
      options.allowLocalDevelopmentTrustBootstrap ?? true;
    this.allowUnanchoredLegacyAdoption =
      options.allowUnanchoredLegacyAdoption ?? false;
    this.lockWaitMs = options.lockWaitMs ?? 10_000;
    this.lockStaleMs = options.lockStaleMs ?? 30_000;
  }

  private async ensureDir(): Promise<void> {
    if (this.dirEnsured) return;
    await mkdir(dirname(this.path), { recursive: true });
    this.dirEnsured = true;
  }

  /**
   * Redact `record`, wrap it in a signed, hash-chained v2 record, and append
   * the signed record as a single JSON line. Append-only.
   *
   * A policy block is a normal audit event — pass a record with
   * `result: "blocked_before_execution"` and it is signed and appended like any
   * other. Blocks are evidence, not errors.
   */
  async append(record: OpenLogRecord): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureDir();
      await this.withAppendLock(async () => {
        const state = await this.loadAppendState();
        // Redact BEFORE the data enters the signed (immutable) payload.
        const safe = redact(record);
        await this.commit(state, {
          actor: actorOf(safe),
          tps: tpsOf(safe),
          event: eventOf(safe),
          data: toEnvelopeData(safe),
        });
      });
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const queued = this.appendQueue.then(task);
    this.appendQueue = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  /** Detect existing audit damage before execution; append still rechecks under its own lock. */
  async assertReady(): Promise<void> {
    await this.ensureDir();
    await this.withAppendLock(async () => {
      const raw = await this.readRaw();
      const continuity = await this.readContinuity();
      const stored = this.configuredTrustedKeys ?? await this.readTrustFile();
      if (stored && continuity && this.alreadyVerified(raw, continuity, validateTrustedKeys(stored))) return;
      const parsed = parseStrict(raw);
      if (parsed.error) throw new Error(`OpenLogs log is malformed at line ${parsed.index}: ${parsed.error}`);
      if (!stored) {
        if (continuity || (parsed.records.length > 0 && !this.allowUnanchoredLegacyAdoption)) {
          throw new Error("OpenLogs trust configuration is missing for existing history. Restore its trust files from backup, or explicitly archive the old history before starting a new audit log.");
        }
        if (!this.allowLocalDevelopmentTrustBootstrap) throw new Error("OpenLogs verifier trust configuration is missing and local-development self-pinning is disabled");
        return; // First use: append creates the key, trust file, and checkpoint together.
      }
      const keys = validateTrustedKeys(stored);
      if (!continuity) {
        if (!this.allowUnanchoredLegacyAdoption && (parsed.records.length > 0 || !this.configuredTrustedKeys)) {
          throw new Error("OpenLogs continuity checkpoint is missing. Restore the audit history and its checkpoint from backup; automatic reset is disabled.");
        }
      } else {
        const checked = checkContinuity(parsed.records, continuity, keys);
        if (!checked.ok) throw new Error(checked.error ?? "OpenLogs continuity check failed");
      }
      const verified = await this.verifyRecords(parsed.records, keys);
      if (!cryptographicChecksOk(verified)) throw new Error(`OpenLogs existing chain failed verification: ${verified.error ?? "unknown verification failure"}`);
    });
  }

  /**
   * The verified log head when `raw` is byte-for-byte what a trusted, signed
   * checkpoint already vouches for. `undefined` means "verify it in full".
   */
  private alreadyVerified(
    raw: Buffer,
    state: OpenLogContinuityState,
    trustedKeys: readonly OpenLogsTrustedKey[],
  ): VerifiedHead | undefined {
    if (!isSignedLogHead(state) || raw.length !== state.logBytes) return undefined;
    if (!isTrusted(state.expectedKid, state.expectedPublicKeyHex, trustedKeys)) return undefined;
    if (state.trustSha256 !== trustDigest(trustedKeys)) return undefined;
    const digest = createHash("sha256").update(raw);
    if (digest.copy().digest("hex") !== state.logSha256.toLowerCase()) return undefined;
    if (!verifyLogHeadSignature(state)) return undefined;
    return {
      recordCount: state.recordCount,
      chainHead: state.chainHead,
      bytes: raw.length,
      digest,
      endsWithNewline: raw.at(-1) === NEWLINE,
      hashAt: (index) =>
        index === state.recordCount - 1 ? state.chainHead : parseStrict(raw).records[index]?.hash,
    };
  }

  /** Verify the existing log (cheaply when unchanged) and load what an append needs. */
  private async loadAppendState(): Promise<AppendState> {
    const raw = await this.readRaw();
    const continuity = await this.readContinuity();

    if (continuity) {
      const stored = this.configuredTrustedKeys ?? (await this.readTrustFile());
      if (stored) {
        const trustedKeys = validateTrustedKeys(stored);
        const head = this.alreadyVerified(raw, continuity, trustedKeys);
        if (head) {
          const keypair = await this.loadSigningKey(continuity.expectedKid);
          this.assertSignerTrusted(keypair, trustedKeys);
          assertActiveKey(keypair, continuity.expectedKid);
          return { head, keypair, trustedKeys };
        }
      }
    }

    const parsed = parseStrict(raw);
    if (parsed.error) {
      throw new Error(`OpenLogs log is malformed at line ${parsed.index}: ${parsed.error}`);
    }
    const { records } = parsed;
    let keypair = await loadOrCreateKeypair(this.keyPath);
    const localTrustExisted =
      !this.configuredTrustedKeys && (await pathExists(this.trustPath));
    if (
      localTrustExisted &&
      !continuity &&
      records.length === 0 &&
      !this.allowUnanchoredLegacyAdoption
    ) {
      throw new Error(
        "OpenLogs log and continuity evidence disappeared while verifier trust remained; refusing automatic reset",
      );
    }
    const trustedKeys = await this.loadTrustForAppend(
      keypair,
      records.length,
      continuity !== undefined,
    );
    if (!continuity) {
      if (records.length > 0 && !this.allowUnanchoredLegacyAdoption) {
        throw new Error(
          "OpenLogs continuity checkpoint disappeared for an existing chain; refusing automatic reset",
        );
      }
    } else {
      const check = checkContinuity(records, continuity, trustedKeys);
      if (!check.ok) throw new Error(check.error ?? "OpenLogs continuity check failed");
      const activeKid = check.activeKid ?? continuity.expectedKid;
      keypair = await this.loadSigningKey(activeKid);
      this.assertSignerTrusted(keypair, trustedKeys);
      assertActiveKey(keypair, activeKid);
    }

    if (records.length > 0) {
      const verification = await this.verifyRecords(records, trustedKeys);
      if (!cryptographicChecksOk(verification)) {
        throw new Error(
          `OpenLogs existing chain failed verification: ${verification.error ?? "unknown verification failure"}`,
        );
      }
    }
    return {
      head: {
        recordCount: records.length,
        chainHead: records.at(-1)?.hash ?? null,
        bytes: raw.length,
        digest: createHash("sha256").update(raw),
        endsWithNewline: raw.length === 0 || raw.at(-1) === NEWLINE,
        hashAt: (index) => records[index]?.hash,
      },
      keypair,
      trustedKeys,
    };
  }

  /** Sign one entry onto the verified head, persist it, then move the checkpoint and anchor. */
  private async commit(
    { head, keypair, trustedKeys }: AppendState,
    entry: { actor: string; tps: string; event: string; data: Record<string, unknown> },
    nextKeypair: OpenLogKeypair = keypair,
  ): Promise<void> {
    await this.assertAnchorAgrees(head, trustedKeys);

    const signed = await signV2Record(createV2Record(entry, head.chainHead), {
      privateKey: keypair.privateKey,
      publicKey: keypair.publicKey,
      kid: keypair.kid,
    });
    await this.assertVerifiableAppend(signed, head.chainHead, trustedKeys);

    const line = Buffer.from(`${head.endsWithNewline ? "" : "\n"}${JSON.stringify(signed)}\n`, "utf8");
    const log = await retryFileContention(() => open(this.path, "a", 0o600));
    try {
      await log.writeFile(line);
      await log.sync();
    } finally {
      await log.close();
    }

    const next = this.signHead(
      {
        recordCount: head.recordCount + 1,
        chainHead: signed.hash,
        logBytes: head.bytes + line.length,
        logSha256: head.digest.copy().update(line).digest("hex"),
      },
      nextKeypair,
      trustedKeys,
    );
    await this.writeJsonAtomic(this.continuityPath, next);
    await this.writeAnchor(next);
  }

  private signHead(
    head: Pick<SignedLogHead, "recordCount" | "chainHead" | "logBytes" | "logSha256">,
    keypair: OpenLogKeypair,
    trustedKeys: readonly OpenLogsTrustedKey[],
  ): SignedLogHead {
    return signLogHead(
      {
        version: 1,
        assurance: "local-development-not-externally-anchored",
        expectedKid: keypair.kid,
        expectedPublicKeyHex: keypair.publicKeyHex,
        ...head,
        trustSha256: trustDigest(trustedKeys),
        signedAt: new Date().toISOString(),
      },
      keypair,
    );
  }

  /** Check the new record alone: everything before it is already verified. */
  private async assertVerifiableAppend(
    signed: OpenLogsV2Record,
    prevHash: string | null,
    trustedKeys: readonly OpenLogsTrustedKey[],
  ): Promise<void> {
    const linked =
      signed.prev_hash === prevHash &&
      signed.hash === computeV2RecordHash(signed.entry, prevHash);
    const checked = await this.verifyRecords([signed], trustedKeys);
    if (!linked || !checked.signatures.ok || !checked.trust.ok) {
      const reason = linked
        ? (checked.signatures.error ?? checked.trust.error ?? "unknown verification failure")
        : "chain link mismatch";
      throw new Error(`OpenLogs refused an unverifiable append: ${reason}`);
    }
  }

  /**
   * Refuse to extend, and so overwrite the anchor of, a log that contradicts it.
   * An anchor that cannot be read at all (say, an unmounted drive) is reported
   * by {@link writeAnchor} instead of stopping work.
   */
  private async assertAnchorAgrees(
    head: VerifiedHead,
    trustedKeys: readonly OpenLogsTrustedKey[],
  ): Promise<void> {
    if (!this.anchorPath) return;
    let raw: string;
    try {
      raw = await readFile(this.anchorPath, "utf8");
    } catch {
      return;
    }
    const check = checkAnchor(parseJson(raw), head, trustedKeys);
    if (!check.ok) {
      throw new Error(`OpenLogs external anchor ${this.anchorPath} disagrees with the local log: ${check.error}`);
    }
  }

  private async writeAnchor(head: SignedLogHead): Promise<void> {
    if (!this.anchorPath) return;
    try {
      await stat(dirname(this.anchorPath));
      await this.writeJsonAtomic(this.anchorPath, head);
    } catch (err) {
      this.onAnchorFailure(
        `could not update the external log anchor ${this.anchorPath} (${(err as Error)?.message ?? String(err)})`,
      );
    }
  }

  /**
   * The signed head of the verified log, to keep somewhere this machine cannot
   * change. Pass it back to {@link verify} later to detect a full local rollback.
   */
  async exportAnchor(): Promise<SignedLogHead> {
    await this.ensureDir();
    return this.withAppendLock(async () => {
      if ((await this.readRaw()).length === 0) throw new Error("OpenLogs has no records to anchor yet");
      const { head, keypair, trustedKeys } = await this.loadAppendState();
      return this.signHead(
        {
          recordCount: head.recordCount,
          chainHead: head.chainHead!,
          logBytes: head.bytes,
          logSha256: head.digest.copy().digest("hex"),
        },
        keypair,
        trustedKeys,
      );
    });
  }

  /**
   * Replace the signing key. The outgoing key signs a record naming its
   * successor, so the whole history still verifies as one chain; afterwards the
   * old private key is removed and new records signed with it are rejected.
   */
  async rotateKey(record: OpenLogRecord): Promise<{ previousKid: string; kid: string }> {
    if (this.configuredTrustedKeys) {
      throw new Error(
        "OpenLogs trust roots are configured explicitly here; add the new key to that configuration instead of rotating locally",
      );
    }
    return this.enqueue(async () => {
      await this.ensureDir();
      return this.withAppendLock(async () => {
        if ((await this.readRaw()).length === 0) {
          throw new Error("OpenLogs has no records yet, so there is no signing key in use to rotate");
        }
        const state = await this.loadAppendState();
        // A leftover pending key from an interrupted attempt was never used; reuse it.
        const next = await loadOrCreateKeypair(pendingKeyPath(this.keyPath));
        const trustedKeys = isTrusted(next.kid, next.publicKeyHex, state.trustedKeys)
          ? state.trustedKeys
          : [...state.trustedKeys, localTrustKey(next)];
        await this.writeTrustFile(trustedKeys);

        const safe = redact(record);
        await this.commit(
          { ...state, trustedKeys },
          {
            actor: actorOf(safe),
            tps: tpsOf(safe),
            event: KEY_ROTATION_EVENT,
            data: {
              ...toEnvelopeData(safe),
              // Added after redaction: a public key looks like a secret to the scrubber.
              rotation: {
                previousKid: state.keypair.kid,
                nextKid: next.kid,
                nextPublicKeyHex: next.publicKeyHex,
              },
            },
          },
          next,
        );
        await promotePendingKey(this.keyPath);
        return { previousKid: state.keypair.kid, kid: next.kid };
      });
    });
  }

  /** Load the signing key, finishing a rotation that stopped just before the key swap. */
  private async loadSigningKey(activeKid: string): Promise<OpenLogKeypair> {
    const keypair = await loadOrCreateKeypair(this.keyPath);
    const pendingPath = pendingKeyPath(this.keyPath);
    if (keypair.kid === activeKid || !(await pathExists(pendingPath))) return keypair;
    const pending = await loadOrCreateKeypair(pendingPath);
    return pending.kid === activeKid ? promotePendingKey(this.keyPath) : keypair;
  }

  private async withAppendLock<T>(fn: () => Promise<T>): Promise<T> {
    const lockPath = `${this.path}.lock`;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    const token = randomBytes(16).toString("hex");
    const deadline = Date.now() + this.lockWaitMs;
    while (!handle) {
      try {
        const acquired = await open(lockPath, "wx", 0o600);
        try {
          await acquired.writeFile(
            JSON.stringify({
              version: 1,
              token,
              pid: process.pid,
              hostname: hostname(),
              createdAtMs: Date.now(),
            }) + "\n",
            "utf8",
          );
          await acquired.sync();
          handle = acquired;
        } catch (err) {
          await acquired.close().catch(() => undefined);
          await unlink(lockPath).catch(() => undefined);
          throw err;
        }
      } catch (err) {
        const held = (err as NodeJS.ErrnoException).code === "EEXIST";
        if (!held && !isTransientFileContention(err)) throw err;
        if (held && (await this.reclaimStaleLock(lockPath))) continue;
        if (Date.now() >= deadline) {
          throw new Error(`OpenLogs append lock timed out: ${lockPath}`, { cause: err });
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
    try {
      return await fn();
    } finally {
      await handle.close().catch(() => undefined);
      try {
        const current = JSON.parse(
          await retryFileContention(() => readFile(lockPath, "utf8")),
        ) as { token?: unknown };
        if (current.token === token) {
          await retryFileContention(() => unlink(lockPath));
          await this.syncDirectory(dirname(lockPath));
        }
      } catch {
        // A missing/replaced lock is not ours to remove.
      }
    }
  }

  private async reclaimStaleLock(lockPath: string): Promise<boolean> {
    let ageMs = 0;
    let ownerPid: number | undefined;
    let ownerHost: string | undefined;
    try {
      const [raw, metadata] = await Promise.all([
        readFile(lockPath, "utf8"),
        stat(lockPath),
      ]);
      ageMs = Date.now() - metadata.mtimeMs;
      try {
        const lock = JSON.parse(raw) as {
          pid?: unknown;
          hostname?: unknown;
          createdAtMs?: unknown;
        };
        if (typeof lock.createdAtMs === "number" && Number.isFinite(lock.createdAtMs)) {
          ageMs = Date.now() - lock.createdAtMs;
        }
        if (typeof lock.pid === "number" && Number.isSafeInteger(lock.pid)) {
          ownerPid = lock.pid;
        }
        if (typeof lock.hostname === "string") ownerHost = lock.hostname;
      } catch {
        // A crashed owner may have left an incomplete lock. Its mtime is the lease.
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return true;
      if (isTransientFileContention(err)) return false;
      throw err;
    }
    if (ageMs < this.lockStaleMs) return false;
    if (ownerHost === hostname() && ownerPid !== undefined && processIsAlive(ownerPid)) {
      return false;
    }

    const tombstone = `${lockPath}.stale.${process.pid}.${randomBytes(8).toString("hex")}`;
    try {
      await rename(lockPath, tombstone);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return true;
      return false;
    }
    await unlink(tombstone).catch(() => undefined);
    await this.syncDirectory(dirname(lockPath));
    return true;
  }

  /** The log's exact bytes; empty when it does not exist yet. */
  private async readRaw(): Promise<Buffer> {
    try {
      return await readFile(this.path);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return Buffer.alloc(0);
      throw err;
    }
  }

  private async readContinuity(): Promise<OpenLogContinuityState | undefined> {
    let raw: string;
    try {
      raw = await readFile(this.continuityPath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw err;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`OpenLogs continuity state is corrupt: ${this.continuityPath}`);
    }
    if (!isContinuityState(parsed)) {
      throw new Error(`OpenLogs continuity state has an invalid shape: ${this.continuityPath}`);
    }
    return parsed;
  }

  private async readTrustFile(): Promise<OpenLogsTrustedKey[] | undefined> {
    let raw: string;
    try {
      raw = await readFile(this.trustPath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw err;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`OpenLogs verifier trust configuration is corrupt: ${this.trustPath}`);
    }
    if (!isTrustConfiguration(parsed)) {
      throw new Error(
        `OpenLogs verifier trust configuration has an invalid shape: ${this.trustPath}`,
      );
    }
    return parsed.trustedKeys;
  }

  private async loadTrustForAppend(
    keypair: OpenLogKeypair,
    recordCount: number,
    continuityEstablished: boolean,
  ): Promise<OpenLogsTrustedKey[]> {
    if (this.configuredTrustedKeys) {
      const keys = validateTrustedKeys(this.configuredTrustedKeys);
      this.assertSignerTrusted(keypair, keys);
      return keys;
    }
    const stored = await this.readTrustFile();
    if (stored) {
      const keys = validateTrustedKeys(stored);
      this.assertSignerTrusted(keypair, keys);
      return keys;
    }
    if (continuityEstablished) {
      throw new Error(
        "OpenLogs verifier trust configuration disappeared after continuity was established; refusing automatic re-pin",
      );
    }
    if (!this.allowLocalDevelopmentTrustBootstrap) {
      throw new Error(
        "OpenLogs verifier trust configuration is missing and local-development self-pinning is disabled",
      );
    }
    if (recordCount > 0 && !this.allowUnanchoredLegacyAdoption) {
      throw new Error(
        "OpenLogs verifier trust configuration disappeared for an existing chain; refusing automatic re-pin",
      );
    }

    const key = localTrustKey(keypair);
    await this.writeTrustFile([key]);
    return [key];
  }

  private async writeTrustFile(trustedKeys: OpenLogsTrustedKey[]): Promise<void> {
    const configuration: StoredTrustConfiguration = {
      version: 1,
      assurance: "local-development-self-pinned-not-externally-anchored",
      trustedKeys,
    };
    await this.writeJsonAtomic(this.trustPath, configuration);
  }

  private async loadTrustForVerify(): Promise<{
    keys: OpenLogsTrustedKey[];
    source: OpenLogVerifyResult["assurance"]["trustSource"];
  }> {
    if (this.configuredTrustedKeys) {
      return {
        keys: validateTrustedKeys(this.configuredTrustedKeys),
        source: "explicit-verifier-configuration",
      };
    }
    const stored = await this.readTrustFile();
    if (!stored) {
      throw new Error(
        "OpenLogs verifier trust configuration is missing; verification will not trust the signing private key",
      );
    }
    return {
      keys: validateTrustedKeys(stored),
      source: "local-development-trust-file",
    };
  }

  private assertSignerTrusted(
    keypair: OpenLogKeypair,
    trustedKeys: readonly OpenLogsTrustedKey[],
  ): void {
    if (!isTrusted(keypair.kid, keypair.publicKeyHex, trustedKeys)) {
      throw new Error(
        `OpenLogs signing key ${keypair.kid} is not present in the independent verifier trust configuration`,
      );
    }
  }

  private verifyRecords(
    records: OpenLogsV2Record[],
    trustedKeys: readonly OpenLogsTrustedKey[],
  ): Promise<VerifyResult> {
    return verifyV2Chain(records, {
      requireSignature: true,
      requireKid: true,
      requireTrustedKey: true,
      requireActorBinding: true,
      trustedKeys: [...trustedKeys],
    });
  }

  private async writeJsonAtomic(path: string, value: unknown): Promise<void> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.tmp.${process.pid}.${randomBytes(8).toString("hex")}`;
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(value, null, 2) + "\n", "utf8");
      await handle.sync();
      await handle.close();
      await retryFileContention(() => rename(temporary, path));
      await this.syncDirectory(dirname(path));
    } catch (err) {
      await handle.close().catch(() => undefined);
      await unlink(temporary).catch(() => undefined);
      throw err;
    }
  }

  private async syncDirectory(path: string): Promise<void> {
    let directory: Awaited<ReturnType<typeof open>> | undefined;
    try {
      directory = await open(path, "r");
      await directory.sync();
    } catch (err) {
      // Windows does not support opening/fsyncing directories. POSIX does, and
      // there durability failures must be observable rather than downgraded.
      if (process.platform !== "win32") throw err;
    } finally {
      await directory?.close().catch(() => undefined);
    }
  }

  /**
   * Read the last `limit` *signed* records (default 50), in chronological
   * order. Malformed/unparseable lines are skipped. Missing file → empty.
   */
  async readSigned(
    limit: number = DEFAULT_READ_LIMIT,
  ): Promise<OpenLogsV2Record[]> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }

    const records: OpenLogsV2Record[] = [];
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        // Skip malformed lines (e.g. an interrupted trailing write).
        continue;
      }
      // Only accept well-formed signed v2 records. Legacy plain-JSONL records
      // (written before signing existed) lack `entry`/`hash` and are ignored
      // here so they don't corrupt chaining or verification.
      const rec = parsed as Partial<OpenLogsV2Record>;
      if (rec && typeof rec === "object" && rec.entry && typeof rec.hash === "string") {
        records.push(rec as OpenLogsV2Record);
      }
    }

    if (limit <= 0) return [];
    return records.length > limit
      ? records.slice(records.length - limit)
      : records;
  }

  /**
   * Return the last `limit` audit records as plain {@link OpenLogRecord}s,
   * unwrapped from their signed envelopes — the shape callers (list.logs /
   * show.logs) expect. Records whose payload isn't a recognizable audit record
   * are skipped. A `started` record is returned only when no outcome followed
   * it: the command is still running, or something stopped it midway.
   */
  async read(limit: number = DEFAULT_READ_LIMIT): Promise<OpenLogRecord[]> {
    if (limit <= 0) return [];
    const records: OpenLogRecord[] = [];
    const completed = new Set<string>();
    for (const signed of await this.readSigned(Number.POSITIVE_INFINITY)) {
      const record = fromEnvelopeData(signed.entry?.data);
      if (!record) continue;
      records.push(record);
      if (record.executionId && record.result !== "started") completed.add(record.executionId);
    }
    return records
      .filter((r) => r.result !== "started" || !r.executionId || !completed.has(r.executionId))
      .slice(-limit);
  }

  /**
   * Verify the integrity and signatures of the whole on-disk chain. Returns the
   * SDK checks plus the durable local continuity checkpoint. Verifier trust is
   * loaded independently from the signing private key. The result labels this
   * as local-development assurance, and reports external anchoring only when a
   * head stored elsewhere (`anchorPath`, or one passed in) agrees with the log.
   */
  async verify(options: { anchor?: unknown } = {}): Promise<OpenLogVerifyResult> {
    await this.ensureDir();
    return this.withAppendLock(async () => {
      let parsed: ParsedLog;
      let trust: Awaited<ReturnType<OpenLogWriter["loadTrustForVerify"]>>;
      let continuity: OpenLogContinuityState | undefined;
      let observedRecords = 0;
      try {
        parsed = parseStrict(await this.readRaw());
        observedRecords = parsed.records.length;
        if (parsed.error) {
          return verificationFailure(
            parsed.records.length,
            `Malformed OpenLogs line ${parsed.index}: ${parsed.error}`,
            parsed.index,
            this.configuredTrustedKeys
              ? "explicit-verifier-configuration"
              : "local-development-trust-file",
          );
        }
        trust = await this.loadTrustForVerify();
        continuity = await this.readContinuity();
      } catch (err) {
        return verificationFailure(
          observedRecords,
          (err as Error).message,
          undefined,
          this.configuredTrustedKeys
            ? "explicit-verifier-configuration"
            : "local-development-trust-file",
        );
      }

      const sdk = await this.verifyRecords(parsed.records, trust.keys);
      const continuityCheck: OpenLogContinuityCheck = continuity
        ? describeContinuity(parsed.records, continuity, trust.keys)
        : {
            ok: false,
            established: false,
            error:
              parsed.records.length > 0
                ? "OpenLogs continuity checkpoint is missing for an existing chain"
                : "OpenLogs has no established continuity evidence",
          };
      const anchor = await this.checkAnchors(options.anchor, parsed.records, trust.keys);
      const ok = sdk.ok && continuityCheck.ok && (anchor?.ok ?? true);
      return {
        ...sdk,
        ok,
        ...(!ok
          ? {
              error: !sdk.ok
                ? sdk.error ?? "OpenLogs cryptographic verification failed"
                : !continuityCheck.ok
                  ? continuityCheck.error
                  : `OpenLogs external anchor: ${anchor?.error}`,
            }
          : {}),
        continuity: continuityCheck,
        ...(anchor ? { anchor } : {}),
        assurance: {
          signing: "local-development",
          externalAnchoring: anchor?.ok ?? false,
          trustSource: trust.source,
        },
      };
    });
  }

  /**
   * True when nothing was ever recorded here: no log, key, trust, checkpoint, or
   * anchor. {@link verify} stays strict and reports that state as unverifiable,
   * because it cannot tell a new installation from one that was wiped completely.
   */
  async isUnused(): Promise<boolean> {
    const evidence = [this.path, this.continuityPath, this.trustPath, resolveKeyPath(this.keyPath)];
    if (this.anchorPath) evidence.push(this.anchorPath);
    return !(await Promise.all(evidence.map(pathExists))).some(Boolean);
  }

  /** Compare with the supplied anchor and the configured one; the first disagreement wins. */
  private async checkAnchors(
    supplied: unknown,
    records: readonly OpenLogsV2Record[],
    trustedKeys: readonly OpenLogsTrustedKey[],
  ): Promise<OpenLogAnchorCheck | undefined> {
    const log = { recordCount: records.length, hashAt: (i: number) => records[i]?.hash };
    const checks: OpenLogAnchorCheck[] = [];
    if (supplied !== undefined) checks.push(checkAnchor(supplied, log, trustedKeys));
    if (this.anchorPath) {
      const path = this.anchorPath;
      try {
        const stored = parseJson(await readFile(path, "utf8"));
        checks.push({ path, ...checkAnchor(stored, log, trustedKeys) });
      } catch (err) {
        checks.push({ path, ok: false, error: `cannot be read (${(err as Error).message})` });
      }
    }
    return checks.find((check) => !check.ok) ?? checks[0];
  }
}

const NEWLINE = 0x0a;

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Parse every line, stopping at the first that is not a signed v2 record. */
function parseStrict(raw: Buffer): ParsedLog {
  const records: OpenLogsV2Record[] = [];
  const lines = raw.toString("utf8").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed) continue;
    const parsed = parseJson(trimmed);
    if (parsed === undefined) return { records, error: "invalid JSON", index: i + 1 };
    if (!isSignedRecordShape(parsed)) {
      return { records, error: "not a signed OpenLogs v2 record", index: i + 1 };
    }
    records.push(parsed);
  }
  return { records };
}

/** Continuity for a verification report, including the checkpoint's own signature. */
function describeContinuity(
  records: readonly OpenLogsV2Record[],
  state: OpenLogContinuityState,
  trustedKeys: readonly OpenLogsTrustedKey[],
): OpenLogContinuityCheck {
  const { activeKid: _activeKid, ...check } = checkContinuity(records, state, trustedKeys);
  if (check.ok && state.signature !== undefined && !(isSignedLogHead(state) && verifyLogHeadSignature(state))) {
    return { ...check, ok: false, error: "OpenLogs continuity checkpoint signature is invalid" };
  }
  return check;
}

function assertActiveKey(keypair: OpenLogKeypair, activeKid: string): void {
  if (keypair.kid !== activeKid) {
    throw new Error(
      `OpenLogs signing key replacement detected: expected ${activeKid}, found ${keypair.kid}`,
    );
  }
}

function localTrustKey(keypair: OpenLogKeypair): OpenLogsTrustedKey {
  return {
    kid: keypair.kid,
    publicKeyHex: keypair.publicKeyHex,
    actorPrefixes: ["user:"],
    description: "Local-development IDEL OpenLogs key (not externally anchored)",
  };
}

function isSignedRecordShape(value: unknown): value is OpenLogsV2Record {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<OpenLogsV2Record>;
  return (
    !!record.entry &&
    typeof record.entry === "object" &&
    record.entry.spec === "openlogs.v2" &&
    typeof record.hash === "string" &&
    record.hash.length > 0 &&
    (record.prev_hash === null || typeof record.prev_hash === "string") &&
    !!record.sig &&
    typeof record.sig === "object"
  );
}

function isTrustConfiguration(value: unknown): value is StoredTrustConfiguration {
  if (!value || typeof value !== "object") return false;
  const config = value as Partial<StoredTrustConfiguration>;
  return (
    config.version === 1 &&
    config.assurance ===
      "local-development-self-pinned-not-externally-anchored" &&
    Array.isArray(config.trustedKeys) &&
    config.trustedKeys.length > 0 &&
    config.trustedKeys.every(isTrustedKeyShape)
  );
}

function isTrustedKeyShape(value: unknown): value is OpenLogsTrustedKey {
  if (!value || typeof value !== "object") return false;
  const key = value as Partial<OpenLogsTrustedKey>;
  return (
    typeof key.kid === "string" &&
    key.kid.length > 0 &&
    typeof key.publicKeyHex === "string" &&
    /^[0-9a-f]+$/i.test(key.publicKeyHex) &&
    key.publicKeyHex.length === 64
  );
}

function validateTrustedKeys(
  values: readonly OpenLogsTrustedKey[],
): OpenLogsTrustedKey[] {
  if (values.length === 0 || !values.every(isTrustedKeyShape)) {
    throw new Error("OpenLogs verifier trust configuration contains no valid keys");
  }
  const kids = new Set<string>();
  for (const key of values) {
    if (kids.has(key.kid!)) {
      throw new Error(`OpenLogs verifier trust configuration duplicates key ${key.kid}`);
    }
    kids.add(key.kid!);
  }
  return values.map((key) => ({ ...key }));
}

function processIsAlive(pid: number): boolean {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

function cryptographicChecksOk(result: VerifyResult): boolean {
  return result.integrity.ok && result.signatures.ok && result.trust.ok;
}

function verificationFailure(
  records: number,
  error: string,
  index?: number,
  trustSource: OpenLogVerifyResult["assurance"]["trustSource"] =
    "local-development-trust-file",
): OpenLogVerifyResult {
  const failed = { ok: false, error, ...(index !== undefined ? { index } : {}) };
  return {
    ok: false,
    records,
    error,
    ...(index !== undefined ? { index } : {}),
    integrity: failed,
    signatures: { ...failed, present: 0, total: records },
    trust: {
      ...failed,
      trusted: 0,
      unresolved: records,
      revoked: 0,
      unsigned: 0,
      actorBound: 0,
      validAtEventTime: 0,
      total: records,
    },
    semantics: {
      ...failed,
      validTps: 0,
      validEvents: 0,
      validIndexes: 0,
      validPolicies: 0,
      total: records,
    },
    policy: { ...failed, mode: "strict-local-continuity" },
    continuity: { ok: false, established: false, error },
    assurance: {
      signing: "local-development",
      externalAnchoring: false,
      trustSource,
    },
  };
}
