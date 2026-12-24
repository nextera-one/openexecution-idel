/**
 * The log head: one small, signed statement about how much of the audit log has
 * already been verified.
 *
 * Verifying every Ed25519 signature on every command makes the cost of a command
 * grow with the length of the history. Instead, the writer keeps a checkpoint
 * that binds the record count, the chain head, and a SHA-256 of the exact log
 * bytes, and signs it with the log key. If those bytes are unchanged, nothing in
 * them needs re-verifying: changing one byte breaks the digest, and changing the
 * digest breaks the signature. Any mismatch falls back to full verification.
 *
 * The same signed statement doubles as an external anchor. A copy kept somewhere
 * else (another disk, a synced folder, a teammate) exposes a rollback that
 * replaces every local file at once, which local evidence alone cannot.
 */

import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

import type { OpenLogsTrustedKey, OpenLogsV2Record } from "@nextera.one/openlogs-sdk";

import type { OpenLogKeypair } from "./keys.js";

/** Event name of the record that hands the log over from one signing key to the next. */
export const KEY_ROTATION_EVENT = "openlogs.key.rotated";

export interface OpenLogContinuityState {
  version: 1;
  assurance: "local-development-not-externally-anchored";
  expectedKid: string;
  expectedPublicKeyHex: string;
  recordCount: number;
  chainHead: string;
  /** Length in bytes of the log this head describes. Absent in older checkpoints. */
  logBytes?: number;
  /** SHA-256 of exactly those bytes. */
  logSha256?: string;
  /** SHA-256 of the verifier trust configuration the log was checked against. */
  trustSha256?: string;
  signedAt?: string;
  /** Ed25519 signature (hex) by `expectedKid` over every field above. */
  signature?: string;
}

/** A checkpoint that carries, and is protected by, a signature. */
export type SignedLogHead = Required<OpenLogContinuityState>;

export interface OpenLogContinuityCheck {
  ok: boolean;
  established: boolean;
  expectedRecords?: number;
  expectedHead?: string;
  error?: string;
}

export interface OpenLogAnchorCheck {
  ok: boolean;
  path?: string;
  /** Records covered by the anchor. */
  records?: number;
  signedAt?: string;
  error?: string;
}

const HEX_64 = /^[0-9a-f]{64}$/i;
const HEX_128 = /^[0-9a-f]{128}$/i;

export function isContinuityState(value: unknown): value is OpenLogContinuityState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<OpenLogContinuityState>;
  return (
    state.version === 1 &&
    state.assurance === "local-development-not-externally-anchored" &&
    typeof state.expectedKid === "string" &&
    state.expectedKid.length > 0 &&
    typeof state.expectedPublicKeyHex === "string" &&
    HEX_64.test(state.expectedPublicKeyHex) &&
    Number.isSafeInteger(state.recordCount) &&
    (state.recordCount ?? 0) > 0 &&
    typeof state.chainHead === "string" &&
    HEX_64.test(state.chainHead)
  );
}

export function isSignedLogHead(value: unknown): value is SignedLogHead {
  if (!isContinuityState(value)) return false;
  return (
    Number.isSafeInteger(value.logBytes) &&
    (value.logBytes ?? 0) > 0 &&
    typeof value.logSha256 === "string" &&
    HEX_64.test(value.logSha256) &&
    typeof value.trustSha256 === "string" &&
    HEX_64.test(value.trustSha256) &&
    typeof value.signedAt === "string" &&
    typeof value.signature === "string" &&
    HEX_128.test(value.signature)
  );
}

/** Domain-separated so a head signature can never be replayed as a record signature. */
function headMessage(head: Omit<SignedLogHead, "signature">): Buffer {
  return Buffer.from(
    JSON.stringify([
      "idel.openlogs.head.v1",
      head.expectedKid,
      head.expectedPublicKeyHex.toLowerCase(),
      head.recordCount,
      head.chainHead.toLowerCase(),
      head.logBytes,
      head.logSha256.toLowerCase(),
      head.trustSha256.toLowerCase(),
      head.signedAt,
    ]),
    "utf8",
  );
}

const base64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

export function signLogHead(
  head: Omit<SignedLogHead, "signature">,
  keypair: OpenLogKeypair,
): SignedLogHead {
  const key = createPrivateKey({
    key: { kty: "OKP", crv: "Ed25519", d: base64Url(keypair.privateKey), x: base64Url(keypair.publicKey) },
    format: "jwk",
  });
  return { ...head, signature: sign(null, headMessage(head), key).toString("hex") };
}

/** True when the head is signed by the key it names. Trust in that key is the caller's check. */
export function verifyLogHeadSignature(head: SignedLogHead): boolean {
  try {
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: base64Url(Buffer.from(head.expectedPublicKeyHex, "hex")) },
      format: "jwk",
    });
    return verify(null, headMessage(head), key, Buffer.from(head.signature, "hex"));
  } catch {
    return false;
  }
}

/** Order-sensitive digest of the trust roots, so changing them forces a full re-verification. */
export function trustDigest(keys: readonly OpenLogsTrustedKey[]): string {
  const canonical = keys.map((key) =>
    Object.entries(key)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function isTrusted(
  kid: string,
  publicKeyHex: string,
  trustedKeys: readonly OpenLogsTrustedKey[],
): boolean {
  return trustedKeys.some(
    (key) => key.kid === kid && key.publicKeyHex.toLowerCase() === publicKeyHex.toLowerCase(),
  );
}

/** The kid a record hands over to, when it is a well-formed key rotation. */
function rotationTarget(record: OpenLogsV2Record): string | undefined {
  if (record.entry.event !== KEY_ROTATION_EVENT) return undefined;
  const data = record.entry.data as { rotation?: { previousKid?: unknown; nextKid?: unknown } } | undefined;
  const rotation = data?.rotation;
  if (!rotation || rotation.previousKid !== record.sig?.kid) return undefined;
  return typeof rotation.nextKid === "string" && rotation.nextKid ? rotation.nextKid : undefined;
}

/**
 * Check records against the checkpoint. A record may change signing key only
 * after a rotation record signed by the previous key. `activeKid` is the key
 * the next record must use.
 */
export function checkContinuity(
  records: readonly OpenLogsV2Record[],
  state: OpenLogContinuityState,
  trustedKeys: readonly OpenLogsTrustedKey[],
): OpenLogContinuityCheck & { activeKid?: string } {
  const base = {
    established: true,
    expectedRecords: state.recordCount,
    expectedHead: state.chainHead,
  };
  const fail = (error: string) => ({ ...base, ok: false, error });
  if (!isTrusted(state.expectedKid, state.expectedPublicKeyHex, trustedKeys)) {
    return fail(`OpenLogs verifier trust replacement detected for ${state.expectedKid}`);
  }
  if (records.length < state.recordCount) {
    return fail(
      `OpenLogs rollback/truncation detected: expected at least ${state.recordCount} records, found ${records.length}`,
    );
  }
  if (records[state.recordCount - 1]?.hash !== state.chainHead) {
    return fail("OpenLogs reset/rewrite detected: checkpoint chain head is absent");
  }
  let activeKid = records[0]?.sig?.kid;
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!;
    if (!activeKid || record.sig?.kid !== activeKid) {
      return fail(`OpenLogs unexpected signing key at record ${i + 1}`);
    }
    activeKid = rotationTarget(record) ?? activeKid;
    if (i === state.recordCount - 1 && activeKid !== state.expectedKid) {
      return fail(`OpenLogs unexpected signing key at record ${i + 1}`);
    }
  }
  return { ...base, ok: true, ...(activeKid ? { activeKid } : {}) };
}

/**
 * Compare a head stored elsewhere with the local chain. The local log may have
 * grown since, but it must still contain the anchored record at its position.
 */
export function checkAnchor(
  anchor: unknown,
  log: { recordCount: number; hashAt: (index: number) => string | undefined },
  trustedKeys: readonly OpenLogsTrustedKey[],
): OpenLogAnchorCheck {
  if (!isSignedLogHead(anchor)) return { ok: false, error: "anchor is not a signed OpenLogs head" };
  const base = { records: anchor.recordCount, signedAt: anchor.signedAt };
  if (!verifyLogHeadSignature(anchor)) return { ...base, ok: false, error: "anchor signature is invalid" };
  if (!isTrusted(anchor.expectedKid, anchor.expectedPublicKeyHex, trustedKeys)) {
    return { ...base, ok: false, error: `anchor was signed by ${anchor.expectedKid}, which this log no longer trusts` };
  }
  if (log.recordCount < anchor.recordCount) {
    return {
      ...base,
      ok: false,
      error: `rollback detected: the anchor covers ${anchor.recordCount} records, this log has ${log.recordCount}`,
    };
  }
  if (log.hashAt(anchor.recordCount - 1) !== anchor.chainHead) {
    return { ...base, ok: false, error: `rewrite detected: record ${anchor.recordCount} differs from the anchored one` };
  }
  return { ...base, ok: true };
}
