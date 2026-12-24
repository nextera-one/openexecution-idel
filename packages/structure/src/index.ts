/**
 * Parser and linter for declarative lowercase IDEL Structure documents.
 *
 * This is the only IDEL Structure grammar. The package toolchain
 * (`@openexecution/structure/toolchain`) builds its typed documents from this
 * AST and adds its own profile rules; it does not parse text itself.
 *
 * Deliberately dependency-free and self-contained in one module so the
 * compiled output can be embedded verbatim by editor tooling (the VS Code
 * IDEL language extension bundles dist/index.js). The only import is the
 * node:crypto builtin, used by digestStructure.
 */

import { createHash } from "node:crypto";

export interface Position {
  line: number;
  column: number;
  offset: number;
}

export interface Span {
  start: Position;
  end: Position;
}

export type StructureValue =
  | { kind: "string"; value: string; span: Span }
  | { kind: "number"; value: number; span: Span }
  | { kind: "boolean"; value: boolean; span: Span }
  | { kind: "token"; name: string; span: Span }
  | { kind: "call"; name: string; args: StructureValue[]; chain: ChainSegment[]; span: Span }
  | { kind: "list"; items: StructureValue[]; span: Span };

export interface ChainSegment {
  name: string;
  args: StructureValue[];
}

export interface Assignment {
  kind: "assignment";
  key: string;
  value: StructureValue;
  span: Span;
}

export interface Block {
  kind: "block";
  verb: string;
  label: string | null;
  entries: Entry[];
  span: Span;
}

export interface UseImport {
  kind: "use";
  source: StructureValue;
  alias: string | null;
  span: Span;
}

export type Entry = Assignment | Block | UseImport;

export interface StructureDocument {
  kind: "document";
  version: string;
  entries: Entry[];
}

export interface StructureDiagnostic {
  severity: "error" | "warning";
  message: string;
  span: Span;
}

export class StructureError extends Error {
  readonly position: Position;
  /** Stable machine-readable reason, e.g. `IDEL_STRUCTURE_DUPLICATE_FIELD`. */
  readonly code: string;

  constructor(message: string, position: Position, code = "IDEL_STRUCTURE_INVALID") {
    super(`${position.line}:${position.column} ${message}`);
    this.name = "StructureError";
    this.position = position;
    this.code = code;
  }
}

type TokenType =
  | "header"
  | "word"
  | "string"
  | "number"
  | "lbrace"
  | "rbrace"
  | "lbracket"
  | "rbracket"
  | "lparen"
  | "rparen"
  | "comma"
  | "equals"
  | "dot"
  | "eof";

interface Token {
  type: TokenType;
  text: string;
  span: Span;
}

const PUNCTUATION: Record<string, TokenType> = {
  "{": "lbrace",
  "}": "rbrace",
  "[": "lbracket",
  "]": "rbracket",
  "(": "lparen",
  ")": "rparen",
  ",": "comma",
  "=": "equals",
  ".": "dot",
};

const SIMPLE_ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

/** Whitespace and `#` or `//` comments. */
const TRIVIA = /(?:\s+|#[^\n]*|\/\/[^\n]*)+/uy;
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?/y;
/** Everything up to a delimiter, so an invalid name is reported as a whole. */
const WORD = /(?:(?!\/\/)[^\s{}[\]()=,"#])+/uy;
const WORD_CHARACTERS = /^[A-Za-z_@][A-Za-z0-9_.:@/-]*$/;

const NAME = /^[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*$/;
/** Enum values may have numeric segments, e.g. `http.status.301`. */
const VALUE_NAME = /^[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)*$/;
const ALIAS = /^[a-z_][a-z0-9_]*$/;

class Tokenizer {
  private readonly source: string;
  private offset = 0;
  private line = 1;
  private lineStart = 0;

  constructor(source: string) {
    this.source = source;
  }

  private position(): Position {
    return { line: this.line, column: this.offset - this.lineStart + 1, offset: this.offset };
  }

  private match(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.offset;
    return pattern.exec(this.source)?.[0];
  }

  /** Move past `text`, which starts at the current offset. */
  private advance(text: string): void {
    for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
      this.line += 1;
      this.lineStart = this.offset + at + 1;
    }
    this.offset += text.length;
  }

  tokenize(): Token[] {
    if (this.source.charCodeAt(0) === 0xfeff) {
      throw new StructureError(
        "UTF-8 byte order marks are forbidden",
        this.position(),
        "IDEL_STRUCTURE_BOM_FORBIDDEN",
      );
    }
    const tokens: Token[] = [];
    for (;;) {
      const trivia = this.match(TRIVIA);
      if (trivia) this.advance(trivia);
      const start = this.position();
      if (this.offset >= this.source.length) {
        tokens.push({ type: "eof", text: "", span: { start, end: start } });
        return tokens;
      }
      const { type, text } = this.readToken(start);
      tokens.push({ type, text, span: { start, end: this.position() } });
    }
  }

  private readToken(start: Position): { type: TokenType; text: string } {
    const character = this.source[this.offset] as string;
    const punctuation = PUNCTUATION[character];
    if (punctuation) {
      this.advance(character);
      return { type: punctuation, text: character };
    }
    if (character === '"') return { type: "string", text: this.readString(start) };

    const number = this.match(NUMBER);
    if (number !== undefined) {
      this.advance(number);
      const rest = this.match(WORD);
      if (rest !== undefined) {
        throw new StructureError(`invalid number "${number}${rest}"`, start, "IDEL_STRUCTURE_INVALID_NUMBER");
      }
      return { type: "number", text: number };
    }

    const word = this.match(WORD) ?? character;
    if (word === "@idel") {
      this.advance(word);
      return { type: "header", text: word };
    }
    if (!WORD_CHARACTERS.test(word)) {
      throw new StructureError(`unexpected text "${word}"`, start, "IDEL_STRUCTURE_INVALID_TOKEN");
    }
    this.advance(word);
    return { type: "word", text: word };
  }

  private readString(start: Position): string {
    const unterminated = (): never => {
      throw new StructureError("unterminated string", start, "IDEL_STRUCTURE_UNCLOSED_STRING");
    };
    const invalid = (reason: string): never => {
      throw new StructureError(reason, start, "IDEL_STRUCTURE_INVALID_STRING");
    };
    let value = "";
    this.offset += 1;
    for (;;) {
      const character = this.source[this.offset];
      if (character === undefined || character === "\n") return unterminated();
      this.offset += 1;
      if (character === '"') return value;
      if (character !== "\\") {
        if (character < " " && character !== "\t" && character !== "\r") {
          invalid("control characters in strings must be escaped");
        }
        value += character;
        continue;
      }
      const escaped = this.source[this.offset];
      if (escaped === undefined || escaped === "\n") return unterminated();
      this.offset += 1;
      if (escaped === "u") {
        const hex = this.source.slice(this.offset, this.offset + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) invalid("invalid unicode string escape");
        this.offset += 4;
        value += String.fromCharCode(Number.parseInt(hex, 16));
        continue;
      }
      value += SIMPLE_ESCAPES[escaped] ?? invalid(`unsupported string escape "\\${escaped}"`);
    }
  }
}

class Parser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(ahead = 0): Token {
    return (this.tokens[this.index + ahead] ?? this.tokens.at(-1)) as Token;
  }

  private next(): Token {
    const token = this.peek();
    if (token.type !== "eof") this.index += 1;
    return token;
  }

  private expect(type: TokenType, description: string, code = "IDEL_STRUCTURE_UNEXPECTED_TOKEN"): Token {
    const token = this.peek();
    if (token.type !== type) {
      throw new StructureError(`expected ${description}, found ${describeToken(token)}`, token.span.start, code);
    }
    return this.next();
  }

  /** Check a word against the form its position requires. */
  private named(token: Token, form: RegExp, what: string, code: string): string {
    if (!form.test(token.text)) {
      throw new StructureError(
        `"${token.text}" is not a valid ${what}; IDEL Structure identifiers are lowercase snake_case`,
        token.span.start,
        code,
      );
    }
    return token.text;
  }

  parseDocument(): StructureDocument {
    const header = this.peek();
    if (header.type !== "header") {
      throw new StructureError(
        'an IDEL Structure document must begin with "@idel <version>"',
        header.span.start,
        "IDEL_STRUCTURE_HEADER_REQUIRED",
      );
    }
    this.next();
    const version = this.expect("number", "a structure language version", "IDEL_STRUCTURE_VERSION_REQUIRED");
    if (version.text !== "1.0") {
      throw new StructureError(
        `unsupported IDEL Structure version ${version.text}`,
        version.span.start,
        "IDEL_STRUCTURE_UNSUPPORTED_VERSION",
      );
    }
    return { kind: "document", version: version.text, entries: this.parseEntries("eof") };
  }

  /** Parse entries up to `end`, which is left for the caller. */
  private parseEntries(end: "eof" | "rbrace", block?: Token): Entry[] {
    const entries: Entry[] = [];
    const assigned = new Set<string>();
    while (this.peek().type !== end) {
      if (block && this.peek().type === "eof") {
        throw new StructureError(
          `block "${block.text}" is never closed`,
          block.span.start,
          "IDEL_STRUCTURE_UNCLOSED_BLOCK",
        );
      }
      const entry = this.parseEntry();
      if (entry.kind === "assignment") {
        // Readers would otherwise disagree on whether the first or last wins.
        if (assigned.has(entry.key)) {
          throw new StructureError(
            `field "${entry.key}" is assigned more than once`,
            entry.span.start,
            "IDEL_STRUCTURE_DUPLICATE_FIELD",
          );
        }
        assigned.add(entry.key);
      }
      entries.push(entry);
    }
    return entries;
  }

  private parseEntry(): Entry {
    const name = this.expect("word", "a block verb or assignment key", "IDEL_STRUCTURE_COMMAND_EXPECTED");
    const after = this.peek();
    if (name.text === "use" && (after.type === "word" || (after.type === "string" && this.peek(1).type !== "lbrace"))) {
      return this.parseUse(name);
    }
    if (after.type === "equals") {
      const key = this.named(name, NAME, "field path", "IDEL_STRUCTURE_INVALID_FIELD_PATH");
      this.next();
      const value = this.parseValue();
      return { kind: "assignment", key, value, span: { start: name.span.start, end: value.span.end } };
    }
    const verb = this.named(name, NAME, "command name", "IDEL_STRUCTURE_INVALID_COMMAND_NAME");
    const label = after.type === "string" ? this.next().text : null;
    this.expect("lbrace", 'an assignment "=", a block label, or "{"', "IDEL_STRUCTURE_BLOCK_REQUIRED");
    const entries = this.parseEntries("rbrace", name);
    const close = this.next();
    return { kind: "block", verb, label, entries, span: { start: name.span.start, end: close.span.end } };
  }

  private parseUse(keyword: Token): UseImport {
    const source = this.parseValue();
    if (this.peek().type !== "word" || this.peek().text !== "as") {
      return { kind: "use", source, alias: null, span: { start: keyword.span.start, end: source.span.end } };
    }
    this.next();
    const alias = this.expect("word", "an import alias", "IDEL_STRUCTURE_ALIAS_REQUIRED");
    return {
      kind: "use",
      source,
      alias: this.named(alias, ALIAS, "alias", "IDEL_STRUCTURE_INVALID_ALIAS"),
      span: { start: keyword.span.start, end: alias.span.end },
    };
  }

  private parseValue(): StructureValue {
    const token = this.next();
    switch (token.type) {
      case "string":
        return { kind: "string", value: token.text, span: token.span };
      case "number":
        return { kind: "number", value: exactNumber(token), span: token.span };
      case "lbracket": {
        const { values, end } = this.parseValues("rbracket", token, "list");
        return { kind: "list", items: values, span: { start: token.span.start, end } };
      }
      case "word":
        return this.parseWordValue(token);
      default:
        throw new StructureError(
          `expected a value, found ${describeToken(token)}`,
          token.span.start,
          "IDEL_STRUCTURE_EXPRESSION_EXPECTED",
        );
    }
  }

  private parseWordValue(token: Token): StructureValue {
    if (token.text === "true" || token.text === "false") {
      return { kind: "boolean", value: token.text === "true", span: token.span };
    }
    if (this.peek().type !== "lparen") {
      const name = this.named(token, VALUE_NAME, "native value", "IDEL_STRUCTURE_INVALID_NATIVE_VALUE");
      return { kind: "token", name, span: token.span };
    }
    const name = this.named(token, NAME, "constructor", "IDEL_STRUCTURE_INVALID_CONSTRUCTOR");
    const call = this.parseValues("rparen", this.next(), "call");
    const chain: ChainSegment[] = [];
    let end = call.end;
    while (this.peek().type === "dot") {
      this.next();
      const method = this.expect("word", "a chained call name");
      const methodName = this.named(method, NAME, "chained call", "IDEL_STRUCTURE_INVALID_CONSTRUCTOR");
      if (this.peek().type !== "lparen") {
        throw new StructureError(
          `chained segment "${methodName}" must be a call`,
          method.span.start,
          "IDEL_STRUCTURE_UNEXPECTED_TOKEN",
        );
      }
      const segment = this.parseValues("rparen", this.next(), "call");
      chain.push({ name: methodName, args: segment.values });
      end = segment.end;
    }
    return { kind: "call", name, args: call.values, chain, span: { start: token.span.start, end } };
  }

  /** Values up to and including `close`. Commas between them are optional. */
  private parseValues(
    close: "rbracket" | "rparen",
    open: Token,
    what: string,
  ): { values: StructureValue[]; end: Position } {
    const values: StructureValue[] = [];
    while (this.peek().type !== close) {
      if (this.peek().type === "eof") {
        throw new StructureError(`${what} is never closed`, open.span.start, "IDEL_STRUCTURE_UNEXPECTED_TOKEN");
      }
      values.push(this.parseValue());
      if (this.peek().type === "comma") this.next();
    }
    return { values, end: this.next().span.end };
  }
}

function describeToken(token: Token): string {
  return token.type === "eof" ? "end of file" : `"${token.text}"`;
}

/** Reject literals a double cannot hold: two different sources must not share one digest. */
function exactNumber(token: Token): number {
  const value = Number(token.text);
  const exact =
    Number.isFinite(value) &&
    (!Number.isInteger(value) || Number.isSafeInteger(value) || String(value) === token.text);
  if (!exact) {
    throw new StructureError(
      `number ${token.text} is outside the supported range`,
      token.span.start,
      "IDEL_STRUCTURE_INVALID_NUMBER",
    );
  }
  return value;
}

/** Parse an IDEL Structure document. Throws {@link StructureError} on invalid input. */
export function parseStructure(source: string): StructureDocument {
  return new Parser(new Tokenizer(source).tokenize()).parseDocument();
}

/**
 * Parse and lint. Never throws: syntax failures are returned as error
 * diagnostics, style issues as warnings. `document` is null when parsing
 * failed. Editor tooling maps these one-to-one onto squiggles.
 */
export function checkStructure(source: string): {
  document: StructureDocument | null;
  diagnostics: StructureDiagnostic[];
} {
  let document: StructureDocument;
  try {
    document = parseStructure(source);
  } catch (error) {
    if (error instanceof StructureError) {
      const position = error.position;
      return {
        document: null,
        diagnostics: [
          {
            severity: "error",
            message: error.message.replace(/^\d+:\d+ /, ""),
            span: { start: position, end: { ...position, column: position.column + 1, offset: position.offset + 1 } },
          },
        ],
      };
    }
    throw error;
  }
  const diagnostics: StructureDiagnostic[] = [];
  const visit = (entry: Entry, depth: number): void => {
    if (entry.kind === "use") return;
    if (entry.kind === "assignment") {
      lintSecretAssignment(entry, diagnostics);
      return;
    }
    const segments = entry.verb.split(".");
    if (segments.length < 2) {
      diagnostics.push({
        severity: "warning",
        message: `block verb "${entry.verb}" should be dotted verb.scope form`,
        span: entry.span,
      });
    }
    if (depth === 0 && segments[0] === "define" && entry.label === null) {
      diagnostics.push({
        severity: "warning",
        message: `top-level "${entry.verb}" block should carry a string label`,
        span: entry.span,
      });
    }
    if (entry.entries.length === 0) {
      diagnostics.push({
        severity: "warning",
        message: `block "${entry.verb}" is empty`,
        span: entry.span,
      });
    }
    for (const child of entry.entries) visit(child, depth + 1);
  };
  for (const entry of document.entries) visit(entry, 0);
  return { document, diagnostics };
}

/**
 * Deterministic canonical text for a parsed document: two-space indentation,
 * one entry per line, comments and incidental whitespace erased, entry order
 * preserved (order is semantic — execute steps run in sequence). Two sources
 * that differ only in formatting canonicalize identically; digests are taken
 * over these bytes so formatting-only edits never change identity.
 */
export function canonicalize(document: StructureDocument): string {
  const lines: string[] = [`@idel ${document.version}`, ""];
  const writeValue = (value: StructureValue): string => {
    switch (value.kind) {
      case "string":
        return quoteStructureString(value.value);
      case "number":
        return String(value.value);
      case "boolean":
        return value.value ? "true" : "false";
      case "token":
        return value.name;
      case "list":
        return `[${value.items.map(writeValue).join(", ")}]`;
      case "call": {
        const head = `${value.name}(${value.args.map(writeValue).join(", ")})`;
        return value.chain.reduce(
          (text, segment) => `${text}.${segment.name}(${segment.args.map(writeValue).join(", ")})`,
          head,
        );
      }
    }
  };
  const writeEntry = (entry: Entry, depth: number): void => {
    const indent = "  ".repeat(depth);
    if (entry.kind === "use") {
      const alias = entry.alias === null ? "" : ` as ${entry.alias}`;
      lines.push(`${indent}use ${writeValue(entry.source)}${alias}`);
      return;
    }
    if (entry.kind === "assignment") {
      lines.push(`${indent}${entry.key} = ${writeValue(entry.value)}`);
      return;
    }
    const label = entry.label === null ? "" : ` ${quoteStructureString(entry.label)}`;
    if (entry.entries.length === 0) {
      lines.push(`${indent}${entry.verb}${label} {}`);
      return;
    }
    lines.push(`${indent}${entry.verb}${label} {`);
    for (const child of entry.entries) writeEntry(child, depth + 1);
    lines.push(`${indent}}`);
  };
  for (const entry of document.entries) writeEntry(entry, 0);
  return `${lines.join("\n")}\n`;
}

/**
 * Encode one arbitrary JavaScript string as a single IDEL Structure string
 * token. The returned token cannot terminate its surrounding assignment,
 * call, or block label.
 */
export function quoteStructureString(value: string): string {
  let encoded = '"';
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index] as string;
    const code = value.charCodeAt(index);
    switch (character) {
      case '"': encoded += '\\"'; break;
      case "\\": encoded += "\\\\"; break;
      case "\b": encoded += "\\b"; break;
      case "\f": encoded += "\\f"; break;
      case "\n": encoded += "\\n"; break;
      case "\r": encoded += "\\r"; break;
      case "\t": encoded += "\\t"; break;
      default:
        encoded += code < 0x20 ? `\\u${code.toString(16).padStart(4, "0")}` : character;
    }
  }
  return `${encoded}"`;
}

/**
 * Content digest of a Structure source: sha256 over its canonical UTF-8
 * bytes, returned as "sha256:<hex>". Formatting-only edits do not change
 * the digest; any semantic edit (including entry reordering) does.
 */
export function digestStructure(source: string): string {
  const canonical = canonicalize(parseStructure(source));
  return `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}

const SECRET_LITERAL_KEYS = new Set(["password", "token", "private_key", "api_key"]);

function lintSecretAssignment(entry: Assignment, diagnostics: StructureDiagnostic[]): void {
  if (!SECRET_LITERAL_KEYS.has(entry.key)) return;
  if (entry.value.kind === "call" && entry.value.name === "secret") return;
  diagnostics.push({
    severity: "warning",
    message: `"${entry.key}" must reference secret("secret://…"), never a literal value`,
    span: entry.span,
  });
}
