/**
 * The typed document the package toolchain works with.
 *
 * Text is parsed by the one IDEL Structure grammar in `index.ts`. This module
 * only reshapes that AST and applies the toolchain's profile: commands are
 * dotted, imports are top-level, and a document contains at least one command.
 */

import {
  parseStructure as parseSyntax,
  StructureError,
  type Assignment,
  type Block,
  type Position,
  type StructureValue as SyntaxValue,
} from "./index.js";

export interface StructureDocument {
  languageVersion: string;
  uses: StructureUse[];
  commands: StructureCommand[];
}

export interface StructureUse {
  source: StructureValue;
  alias?: string;
}

export interface StructureCommand {
  name: string;
  label?: string;
  assignments: StructureAssignment[];
  commands: StructureCommand[];
}

export interface StructureAssignment {
  path: string;
  value: StructureValue;
}

export interface StructureConstructor {
  kind: "constructor";
  name: string;
  arguments: StructureValue[];
  /** Selectors applied to the result, e.g. `.field("id")`. Absent when there are none. */
  chain?: StructureChainSegment[];
}

export interface StructureChainSegment {
  name: string;
  arguments: StructureValue[];
}

export interface StructureEnum {
  kind: "enum";
  name: string;
}

export type StructureValue =
  | string
  | number
  | boolean
  | StructureConstructor
  | StructureEnum
  | StructureValue[];

const COMMAND = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/;

export class StructureSyntaxError extends Error {
  override readonly name = "StructureSyntaxError";

  constructor(
    readonly code: string,
    message: string,
    readonly line: number,
    readonly column: number,
  ) {
    super(`${line}:${column}: ${message}`);
  }
}

export function parseStructure(source: string): StructureDocument {
  let syntax;
  try {
    syntax = parseSyntax(source);
  } catch (error) {
    if (!(error instanceof StructureError)) throw error;
    fail(error.position, error.code, error.message.replace(/^\d+:\d+ /u, ""));
  }

  const uses: StructureUse[] = [];
  const commands: StructureCommand[] = [];
  for (const entry of syntax.entries) {
    if (entry.kind === "use") {
      uses.push({
        source: typedValue(entry.source),
        ...(entry.alias === null ? {} : { alias: entry.alias }),
      });
    } else if (entry.kind === "block") {
      commands.push(command(entry));
    } else {
      fail(entry.span.start, "IDEL_STRUCTURE_BLOCK_REQUIRED", `field ${entry.key} must be inside a command`);
    }
  }
  if (commands.length === 0) {
    fail({ line: 1, column: 1 }, "IDEL_STRUCTURE_COMMAND_REQUIRED", "document must contain at least one command");
  }
  return { languageVersion: syntax.version, uses, commands };
}

function command(block: Block): StructureCommand {
  if (!COMMAND.test(block.verb)) {
    fail(
      block.span.start,
      "IDEL_STRUCTURE_INVALID_COMMAND_NAME",
      `${block.verb} is not a command name; commands are lowercase dotted identifiers`,
    );
  }
  const assignments: StructureAssignment[] = [];
  const commands: StructureCommand[] = [];
  for (const entry of block.entries) {
    if (entry.kind === "assignment") assignments.push(assignment(entry));
    else if (entry.kind === "block") commands.push(command(entry));
    else fail(entry.span.start, "IDEL_STRUCTURE_INVALID_COMMAND", "use is only valid at the top of a document");
  }
  return {
    name: block.verb,
    ...(block.label === null ? {} : { label: block.label }),
    assignments,
    commands,
  };
}

function assignment(entry: Assignment): StructureAssignment {
  return { path: entry.key, value: typedValue(entry.value) };
}

function typedValue(value: SyntaxValue): StructureValue {
  switch (value.kind) {
    case "string":
    case "boolean":
      return value.value;
    case "number":
      // Canonical CBOR encodes integers, so they must be exact here.
      if (Number.isInteger(value.value) && !Number.isSafeInteger(value.value)) {
        fail(
          value.span.start,
          "IDEL_STRUCTURE_INVALID_NUMBER",
          `number ${value.value} is outside the supported range`,
        );
      }
      return value.value;
    case "token":
      return { kind: "enum", name: value.name };
    case "list":
      return value.items.map(typedValue);
    case "call":
      return {
        kind: "constructor",
        name: value.name,
        arguments: value.args.map(typedValue),
        ...(value.chain.length === 0
          ? {}
          : { chain: value.chain.map((segment) => ({ name: segment.name, arguments: segment.args.map(typedValue) })) }),
      };
  }
}

function fail(at: Pick<Position, "line" | "column">, code: string, message: string): never {
  throw new StructureSyntaxError(code, message, at.line, at.column);
}
