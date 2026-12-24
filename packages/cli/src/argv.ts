/**
 * argv handling. We deliberately keep a *small custom layer around raw argv*
 * (spec §10) rather than a generic CLI parser, so IDEL's `verb.scope key=value`
 * syntax is not mangled by an opinionated flag parser.
 *
 * Runtime flags use the `--flag` form and are stripped out; everything that is
 * left over is the IDEL command line, reassembled verbatim and handed to the
 * runtime's own parser.
 */

export interface CliInvocation {
  /** Top-level execution, package-management, agent, terminal, or server surface. */
  mode:
    | "run"
    | "structure-run"
    | "package"
    | "universal"
    | "ask"
    | "learn"
    | "promote"
    | "registry"
    | "logs"
    | "function"
    | "terminal"
    | "connect"
    | "serve"
    | "completion"
    | "help"
    | "version";
  /**
   * The reassembled IDEL command string (run mode), NL intent (ask), CLI name
   * (learn/promote), registry subcommand, or package command.
   */
  command: string;
  /** Positional arguments after the top-level package command. */
  arguments: string[];
  /** Whether the command is a native passthrough (leading `!`). */
  native: boolean;
  flags: CliFlags;
}

export interface CliFlags {
  dryRun: boolean;
  ci: boolean;
  noNative: boolean;
  enableNativeTerminal: boolean;
  cors: boolean;
  yes: boolean;
  json: boolean;
  policyPath?: string;
  environment?: string;
  /** `idel serve` HTTP port (default 7878). */
  port?: number;
  /** `idel serve` bind host (default 127.0.0.1, loopback only). */
  host?: string;
  /** `idel serve` directory of built UI assets to serve at `/`. */
  staticDir?: string;
  /** `idel serve` open the URL in the default browser on start. */
  open?: boolean;
  /** `idel learn` write accepted defs to the custom draft layer (default: preview only). */
  write?: boolean;
  /** `idel run.function` directory scanned for *.func.idel (default: cwd). */
  functionRoot?: string;
  /** `idel run.function` write the rendered receipt here. */
  receiptPath?: string;
  manifestPath?: string;
  outputPath?: string;
  lockfilePath?: string;
  force: boolean;
  immutable: boolean;
  offline: boolean;
  registryUrl?: string;
  cachePath?: string;
  filePath?: string;
  repositoryKind?: string;
  endpoint?: string;
  adapter?: string;
  purpose?: string;
  repositoryName?: string;
}

const RUNTIME_FLAGS = new Set([
  "--dry-run",
  "--ci",
  "--no-native",
  "--enable-native-terminal",
  "--native-terminal",
  "--cors",
  "--yes",
  "--json",
  "--open",
  "--write",
]);
const RUNTIME_VALUE_FLAGS = new Set([
  "--policy",
  "--env",
  "--functions",
  "--receipt",
  "--port",
  "--host",
  "--static",
]);

/** Subcommands handled by the package client (`idel init`, `idel pack`, ...). */
const PACKAGE_COMMANDS = new Set(["init", "pack", "lock", "install", "verify"]);
/** Subcommands handled by the project/repository client. */
const UNIVERSAL_COMMANDS = new Set([
  "world",
  "new",
  "validate",
  "format",
  "compile",
  "resolve",
  "add",
  "update",
  "remove",
  "outdated",
  "why",
  "repository",
  "repo",
  "permissions",
]);

/**
 * Flags owned by the package/project/workflow subcommands above. They collide
 * with ordinary tool flags (`git push --force`, `tar --file x`), so they are
 * recognized only for those subcommands. Everywhere else, native passthrough
 * included, they stay in the command line verbatim: silently dropping one would
 * run a different command from the one that was reviewed.
 */
const TOOLCHAIN_FLAGS = new Set(["--force", "--immutable", "--offline"]);
const TOOLCHAIN_VALUE_FLAGS = new Set([
  "--manifest",
  "--output",
  "--lockfile",
  "--registry",
  "--cache",
  "--file",
  "--kind",
  "--endpoint",
  "--adapter",
  "--purpose",
  "--repository",
]);

function usesToolchainFlags(argv: string[]): boolean {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (RUNTIME_FLAGS.has(arg) || TOOLCHAIN_FLAGS.has(arg)) continue;
    if (RUNTIME_VALUE_FLAGS.has(arg) || TOOLCHAIN_VALUE_FLAGS.has(arg)) {
      i++;
      continue;
    }
    return (
      arg === "run" ||
      arg.endsWith(".idel") ||
      PACKAGE_COMMANDS.has(arg) ||
      UNIVERSAL_COMMANDS.has(arg)
    );
  }
  return false;
}

export function parseArgv(argv: string[]): CliInvocation {
  const flags: CliFlags = {
    dryRun: false,
    ci: false,
    noNative: false,
    enableNativeTerminal: false,
    cors: false,
    yes: false,
    json: false,
    force: false,
    immutable: false,
    offline: false,
  };

  // Pull recognized runtime flags out of the stream; keep order of the rest.
  const rest: string[] = [];
  const toolchain = usesToolchainFlags(argv);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (RUNTIME_FLAGS.has(arg) || (toolchain && TOOLCHAIN_FLAGS.has(arg))) {
      if (arg === "--dry-run") flags.dryRun = true;
      else if (arg === "--ci") flags.ci = true;
      else if (arg === "--no-native") flags.noNative = true;
      else if (arg === "--enable-native-terminal" || arg === "--native-terminal") {
        flags.enableNativeTerminal = true;
      }
      else if (arg === "--cors") flags.cors = true;
      else if (arg === "--yes") flags.yes = true;
      else if (arg === "--json") flags.json = true;
      else if (arg === "--open") flags.open = true;
      else if (arg === "--write") flags.write = true;
      else if (arg === "--force") flags.force = true;
      else if (arg === "--immutable") flags.immutable = true;
      else if (arg === "--offline") flags.offline = true;
      continue;
    }
    if (RUNTIME_VALUE_FLAGS.has(arg) || (toolchain && TOOLCHAIN_VALUE_FLAGS.has(arg))) {
      const value = argv[i + 1];
      if (value === undefined) {
        throw new Error(`Flag ${arg} requires a value`);
      }
      if (arg === "--policy") flags.policyPath = value;
      else if (arg === "--env") flags.environment = value;
      else if (arg === "--functions") flags.functionRoot = value;
      else if (arg === "--receipt") flags.receiptPath = value;
      else if (arg === "--host") flags.host = value;
      else if (arg === "--static") flags.staticDir = value;
      else if (arg === "--port") {
        const port = Number.parseInt(value, 10);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          throw new Error(`Flag --port requires a valid port number, got "${value}"`);
        }
        flags.port = port;
      }
      else if (arg === "--manifest") flags.manifestPath = value;
      else if (arg === "--output") flags.outputPath = value;
      else if (arg === "--lockfile") flags.lockfilePath = value;
      else if (arg === "--registry") flags.registryUrl = value;
      else if (arg === "--cache") flags.cachePath = value;
      else if (arg === "--file") flags.filePath = value;
      else if (arg === "--kind") flags.repositoryKind = value;
      else if (arg === "--endpoint") flags.endpoint = value;
      else if (arg === "--adapter") flags.adapter = value;
      else if (arg === "--purpose") flags.purpose = value;
      else if (arg === "--repository") flags.repositoryName = value;
      i++;
      continue;
    }
    rest.push(arg);
  }

  const first = rest[0];

  if (first === undefined || first === "help" || first === "--help" || first === "-h") {
    return { mode: "help", command: "", arguments: [], native: false, flags };
  }
  if (first === "version" || first === "--version" || first === "-v") {
    return { mode: "version", command: "", arguments: [], native: false, flags };
  }
  if (first === "terminal") {
    return { mode: "terminal", command: "", arguments: [], native: false, flags };
  }
  if (first === "connect") {
    return {
      mode: "connect",
      command: rest.slice(1).join(" ").trim(),
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }
  if (first === "serve") {
    return { mode: "serve", command: "", arguments: [], native: false, flags };
  }
  if (first === "ask") {
    // `idel ask "<natural language intent>"` — the embedded AI console.
    return {
      mode: "ask",
      command: rest.slice(1).join(" "),
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }
  if (first === "learn") {
    // `idel learn <cli>` — introspect an installed CLI and draft IDEL defs.
    return {
      mode: "learn",
      command: rest.slice(1).join(" ").trim(),
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }
  if (first === "promote") {
    // `idel promote <cli>` — promote learned drafts to the signed official layer.
    return {
      mode: "promote",
      command: rest.slice(1).join(" ").trim(),
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }
  if (first === "registry") {
    // `idel registry <subcommand>` — registry-layer maintenance (e.g. verify).
    return {
      mode: "registry",
      command: rest.slice(1).join(" ").trim(),
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }
  if (first === "logs") {
    // `idel logs <subcommand>` — audit-log maintenance (verify, anchor, rotate-key).
    return {
      mode: "logs",
      command: rest.slice(1).join(" ").trim(),
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }
  if (first === "run.function" || first === "verify.execution") {
    // Function-runtime commands keep IDEL's verb.scope shape but are handled
    // by the function executor, not the command pipeline.
    const rest_ = rest.slice(1).join(" ").trim();
    return {
      mode: "function",
      command: `${first} ${rest_}`.trim(),
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }
  if (first === "completion") {
    // `idel completion <partial...>` — used by shells / the interactive REPL.
    return {
      mode: "completion",
      command: rest.slice(1).join(" "),
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }

  if (
    (first === "run" &&
      (rest[1]?.endsWith(".idel") === true || flags.filePath !== undefined)) ||
    (rest.length === 1 && first.endsWith(".idel"))
  ) {
    const file = first === "run" ? (rest[1] ?? flags.filePath!) : first;
    return {
      mode: "structure-run",
      command: file,
      arguments: [file],
      native: false,
      flags,
    };
  }

  if (PACKAGE_COMMANDS.has(first)) {
    return {
      mode: "package",
      command: first,
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }

  if (UNIVERSAL_COMMANDS.has(first)) {
    return {
      mode: "universal",
      command: first === "repo" ? "repository" : first,
      arguments: rest.slice(1),
      native: false,
      flags,
    };
  }

  if (first === "editor" || first === "edit") {
    const args = rest.slice(1);
    return {
      mode: "run",
      command: editorAliasCommand(args),
      arguments: args,
      native: false,
      flags,
    };
  }

  // Native passthrough: `idel ! rm -rf dist` or `idel native.run command="..."`.
  if (first === "!") {
    return {
      mode: "run",
      command: rest.slice(1).join(" "),
      arguments: rest.slice(1),
      native: true,
      flags,
    };
  }

  // One-shot IDEL: reassemble the remaining tokens verbatim.
  return {
    mode: "run",
    command: rest.join(" "),
    arguments: rest,
    native: false,
    flags,
  };
}

function editorAliasCommand(args: string[]): string {
  if (args.length === 0) return "edit.file";
  const [first, ...rest] = args;
  if (first === undefined) return "edit.file";
  if (first.includes("=")) return `edit.file ${args.join(" ")}`;
  return `edit.file path=${quoteParamValue(first)}${rest.length ? ` ${rest.join(" ")}` : ""}`;
}

function quoteParamValue(value: string): string {
  if (!/[\s"'\\]/.test(value)) return value;
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}
