import { createHash } from "node:crypto";

import { canonicalCborBytes } from "./canonical-cbor.js";
import {
  parseStructure,
  type StructureCommand,
  type StructureDocument,
  type StructureValue,
} from "./parser.js";

/** Documents whose commands run, in the order written. */
export const EXECUTABLE_ROOTS: ReadonlySet<string> = new Set([
  "define.intent.workflow",
  "define.execution.plan",
  "define.workflow.execution",
]);

export interface CompiledStructure {
  document: StructureDocument;
  canonical: Record<string, unknown>;
  bytes: Buffer;
  digest: string;
}

export function compileStructure(
  source: string | StructureDocument,
): CompiledStructure {
  const document =
    typeof source === "string" ? parseStructure(source) : source;
  const canonical = canonicalDocument(document);
  const bytes = canonicalCborBytes(canonical);
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  return { document, canonical, bytes, digest };
}

export function compileStructureBytes(
  source: string | StructureDocument,
): Buffer {
  return compileStructure(source).bytes;
}

export function compileStructureDigest(
  source: string | StructureDocument,
): string {
  return compileStructure(source).digest;
}

/**
 * The content a digest identifies. Declarations mean the same in any order, so
 * they are sorted. The steps of an executable document do not: reordering them
 * is a different workflow and must produce a different digest.
 */
export function canonicalDocument(
  document: StructureDocument,
): Record<string, unknown> {
  const uses = document.uses
    .map((entry) => canonicalValue(entry.source))
    .sort(compareCanonical);
  const commands = document.commands
    .map((command) => canonicalCommand(command, EXECUTABLE_ROOTS.has(command.name)))
    .sort(compareCanonical);
  return {
    language: `idel/${document.languageVersion}`,
    uses,
    commands,
  };
}

function canonicalCommand(command: StructureCommand, ordered: boolean): Record<string, unknown> {
  const fields = Object.fromEntries(
    [...command.assignments]
      .sort((left, right) => compareText(left.path, right.path))
      .map((assignment) => [
        assignment.path,
        canonicalValue(assignment.value),
      ]),
  );
  const commands = command.commands.map((child) => canonicalCommand(child, ordered));
  if (!ordered) commands.sort(compareCanonical);
  return {
    command: command.name,
    ...(command.label === undefined ? {} : { label: command.label }),
    fields,
    commands,
  };
}

function canonicalValue(value: StructureValue): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (
    typeof value === "object" &&
    value !== null &&
    value.kind === "constructor"
  ) {
    return {
      constructor: value.name,
      arguments: value.arguments.map(canonicalValue),
      ...(value.chain === undefined
        ? {}
        : {
            chain: value.chain.map((segment) => ({
              constructor: segment.name,
              arguments: segment.arguments.map(canonicalValue),
            })),
          }),
    };
  }
  if (
    typeof value === "object" &&
    value !== null &&
    value.kind === "enum"
  ) {
    return { enum: value.name };
  }
  return value;
}

function compareCanonical(left: unknown, right: unknown): number {
  return Buffer.compare(canonicalCborBytes(left), canonicalCborBytes(right));
}

function compareText(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}
