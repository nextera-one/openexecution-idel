import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { parseArgv } from "./argv.js";
import { compareReleases, newestVersions, parseCoordinate } from "./repository-versions.js";
import { runUniversalCommand } from "./universal-command.js";

const DIGEST = (character: string) => `sha256:${character.repeat(64)}`;

function idelPackage(name: string, version: string, extra: object = {}): object {
  return {
    spec: "openexecution.org/idel-registry/package-version/v1",
    name,
    version,
    bundle: { digest: DIGEST(version[0]!), size: 10, url: "http://127.0.0.1/unused" },
    manifestDigest: DIGEST("a"),
    publisher: "idel-key://test",
    signature: DIGEST("b"),
    provenance: "openlogs://test",
    sbom: DIGEST("c"),
    trustLevel: "L0",
    permissionsDigest: DIGEST("d"),
    dependencies: {},
    lifecycle: "published",
    ...extra,
  };
}

let server: Server;
let origin: string;
let pages: Record<string, unknown>;
let root: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    const page = pages[request.url ?? ""];
    response.statusCode = page === undefined ? 404 : 200;
    response.end(typeof page === "string" ? page : JSON.stringify(page));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "idel-versions-"));
  const listing = (name: string, items: object[]) => ({
    [`/v1/packages/${name}/versions`]: {
      spec: "openexecution.org/idel-registry/package-versions/v1",
      items,
    },
  });
  pages = {
    "/npm/vue": {
      "dist-tags": { latest: "4.0.1" },
      versions: { "3.4.0": {}, "3.5.0": {}, "3.6.0-beta.1": {}, "4.0.1": {} },
    },
    "/npm/@scope%2ftool": { "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": {} } },
    "/pypi/my-lib/": { versions: ["1.0", "1.10", "1.9", "2.0rc1"] },
    "/cargo/se/rd/serde":
      '{"vers":"1.0.1","yanked":false}\n{"vers":"1.0.2","yanked":false}\n{"vers":"1.0.3","yanked":true}\n',
    "/maven/one/nextera/bom/maven-metadata.xml":
      "<metadata><versioning><versions><version>1.0.0</version><version>1.0.3</version><version>1.1.0-SNAPSHOT</version></versions></versioning></metadata>",
    "/.well-known/idel-registry": {
      spec: "openexecution.org/idel-registry/v1",
      kind: "public",
      api: `${origin}/v1`,
      blobs: `${origin}/blobs`,
      identity: `${origin}/identity`,
      evidence: `${origin}/evidence`,
      capabilities: ["packages"],
      rootMetadata: `${origin}/tuf/root.json`,
    },
    ...listing("test/a", [
      idelPackage("@test/a", "1.0.0", { dependencies: { "@test/b": "^1.0.0" } }),
      idelPackage("@test/a", "1.2.0", { dependencies: { "@test/b": "^1.0.0" } }),
      idelPackage("@test/a", "2.0.0"),
    ]),
    ...listing("test/b", [idelPackage("@test/b", "1.0.0"), idelPackage("@test/b", "1.1.0")]),
  };
  return () => rm(root, { recursive: true, force: true });
});

async function idel(...args: string[]) {
  const output = await runUniversalCommand(parseArgv([...args, "--json"]), root);
  const { result, error } = JSON.parse(output.text) as {
    result: Record<string, unknown> & { dependencies: Record<string, unknown>[]; updated: unknown };
    error?: { code: string; message: string };
  };
  return { exitCode: output.exitCode, result, error };
}

describe("coordinates", () => {
  it("changes only the version", () => {
    expect(parseCoordinate("pkg:npm/%40scope/tool@1.0.0?arch=x64#sub")?.withVersion("2.0.0+b")).toBe(
      "pkg:npm/%40scope/tool@2.0.0%2Bb?arch=x64#sub",
    );
    expect(parseCoordinate("pkg:npm/@scope/tool@1.0.0")).toMatchObject({ name: "@scope/tool", version: "1.0.0" });
    expect(parseCoordinate("pkg:npm/@scope/tool")).toBeUndefined();
    const pinned = `idel://packages.idel.world/@test/a@1.0.0#${DIGEST("1")}`;
    expect(parseCoordinate(pinned)?.withVersion("2.0.0", DIGEST("2"))).toBe(
      `idel://packages.idel.world/@test/a@2.0.0#${DIGEST("2")}`,
    );
  });
});

describe("choosing versions", () => {
  it("orders versions that are not semantic", () => {
    expect(["1.10", "1.9", "1.0-SNAPSHOT", "1.0", "2.0rc1", "2.0"].sort(compareReleases)).toEqual([
      "1.0-SNAPSHOT", "1.0", "1.9", "1.10", "2.0rc1", "2.0",
    ]);
  });

  it("never offers a prerelease or crosses a breaking boundary silently", () => {
    const versions = ["0.1.0", "0.1.4", "0.2.0", "1.0.0", "2.0.0-rc.1"];
    expect(newestVersions("0.1.0", { versions })).toEqual({ latest: "1.0.0", compatible: "0.1.4" });
    // Already ahead of what the repository recommends: stay put.
    expect(newestVersions("1.0.0", { versions, latest: "0.2.0" })).toEqual({ latest: "1.0.0", compatible: "1.0.0" });
  });
});

describe("outdated and update in a project", () => {
  beforeEach(async () => {
    await writeFile(join(root, "project.idel"), '@idel 1.0\n\ndefine.project.application "app" {\n  # keep me\n}\n');
    await writeFile(
      join(root, "repositories.idel"),
      `@idel 1.0\n\ndefine.repository.catalog "global" {\n${["npm", "pypi", "cargo", "maven"]
        .map((kind) => `  register.repository.provider "local-${kind}" { kind = repository.${kind} endpoint = uri("${origin}/${kind}") }\n`)
        .join("")}}\n`,
    );
  });
  const add = (coordinate: string, kind?: string) =>
    idel("add", coordinate, ...(kind ? ["--repository", `local-${kind}`] : []));

  it("checks every supported repository", async () => {
    await add("pkg:npm/vue@3.4.0", "npm");
    await add("pkg:npm/@scope/tool@1.0.0", "npm");
    await add("pkg:pypi/My_Lib@1.9", "pypi");
    await add("pkg:cargo/serde@1.0.1", "cargo");
    await add("pkg:maven/one.nextera/bom@1.0.0", "maven");
    await add(`idel://${origin.slice(7)}/@test/a@1.0.0`);
    const { result } = await idel("outdated");
    expect(result.dependencies.map(({ name, status, compatible, latest }) => [name, status, compatible, latest])).toEqual([
      ["vue", "outdated", "3.5.0", "4.0.1"],
      ["tool", "current", "1.0.0", "1.0.0"],
      ["my-lib", "outdated", "1.10", "1.10"],
      ["serde", "outdated", "1.0.2", "1.0.2"],
      ["bom", "outdated", "1.0.3", "1.0.3"],
      ["a", "outdated", "1.2.0", "2.0.0"],
    ]);
    expect(result).toMatchObject({ outdated: 5, checked: true });
  });

  it("updates within the compatible range, keeps comments, and re-locks", async () => {
    await add("pkg:npm/vue@3.4.0", "npm");
    const preview = await idel("update", "--dry-run");
    expect(preview.result).toMatchObject({ written: false, updated: [{ name: "vue", from: "3.4.0", to: "3.5.0" }] });
    expect(await readFile(join(root, "project.idel"), "utf8")).toContain("vue@3.4.0");

    expect((await idel("update")).result.written).toBe(true);
    const project = await readFile(join(root, "project.idel"), "utf8");
    expect(project).toContain("vue@3.5.0");
    expect(project).toContain("# keep me");
    expect(await readFile(join(root, "idel.lock"), "utf8")).toContain("vue@3.5.0");

    expect((await idel("update", "vue@latest")).result.updated).toEqual([{ name: "vue", from: "3.5.0", to: "4.0.1" }]);
    expect((await idel("update", "vue@9.0.0")).error?.code).toBe("IDEL_UPDATE_VERSION_NOT_FOUND");
    expect((await idel("update", "react")).error?.code).toBe("IDEL_DEPENDENCY_NOT_FOUND");
  });

  it("moves a pinned digest together with its version", async () => {
    await add(`idel://${origin.slice(7)}/@test/a@1.0.0#${DIGEST("1")}`);
    pages["/v1/packages/test/a/versions"] = {
      spec: "openexecution.org/idel-registry/package-versions/v1",
      items: [idelPackage("@test/a", "1.0.0"), idelPackage("@test/a", "1.3.0", {
        bundle: { digest: DIGEST("e"), size: 10, url: "http://127.0.0.1/unused" },
      })],
    };
    await idel("update");
    const project = await readFile(join(root, "project.idel"), "utf8");
    expect(project).toContain(`@test/a@1.3.0#${DIGEST("e")}`);
    expect(project).toContain(`integrity = digest("${DIGEST("e")}")`);
    expect(project).not.toContain(DIGEST("1"));
  });

  it("changes nothing when a repository cannot be reached", async () => {
    await add("pkg:npm/vue@3.4.0", "npm");
    await add("pkg:npm/missing@1.0.0", "npm");
    const { result } = await idel("outdated");
    expect(result.checked).toBe(false);
    expect(result.dependencies[1]).toMatchObject({ status: "error", message: expect.stringMatching(/not found/) });
    expect((await idel("update")).error?.code).toBe("IDEL_UPDATE_CHECK_FAILED");
    expect(await readFile(join(root, "project.idel"), "utf8")).toContain("vue@3.4.0");
  });

  it("says what it cannot check instead of guessing", async () => {
    await add("pkg:nuget/Some.Lib@1.0.0");
    await add(`git+https://github.com/x/y.git#${"a".repeat(40)}`);
    const { result } = await idel("outdated");
    expect(result.dependencies.map(({ status }) => status)).toEqual(["unsupported", "pinned"]);
  });
});

describe("outdated and update in a package", () => {
  beforeEach(async () => {
    await idelPackageProject("^1.0.0");
  });

  async function idelPackageProject(range: string): Promise<void> {
    await writeFile(
      join(root, "package.idel"),
      `@idel 1.0

define.package.manifest "@test/root" {
  version = semver("1.0.0")
  summary = "Root"
  license = spdx("Apache-2.0")
  export.intent "root" { source = path("root.idel") }
  depend.package "@test/a" { version = range("${range}") }
  configure.runtime.engine "idel" { version = range(">=1.0.0 <2.0.0") trust = trust.l0.declarative }
  authorize.publisher.namespace "@test" { authority = idelkey("https://key.idel.world") }
  require.evidence.release { provenance = required sbom = required conformance = ["idel-package-v1"] }
}
`,
    );
  }
  const registry = () => ["--registry", origin];

  it("reports and applies updates inside the declared range", async () => {
    await idelPackageProject("1.0.0");
    await idel("resolve", ...registry());
    await idelPackageProject("^1.0.0");

    expect((await idel("outdated", ...registry())).result.dependencies).toEqual([
      { name: "@test/a", range: "^1.0.0", status: "outdated", current: "1.0.0", compatible: "1.2.0", latest: "2.0.0" },
    ]);
    expect((await idel("update", ...registry())).result.updated).toEqual([
      { name: "@test/a", from: "1.0.0", to: "1.2.0" },
    ]);
  });

  it("keeps other packages where they are when one is named", async () => {
    pages["/v1/packages/test/b/versions"] = {
      spec: "openexecution.org/idel-registry/package-versions/v1",
      items: [idelPackage("@test/b", "1.0.0")],
    };
    await idel("resolve", ...registry());
    (pages["/v1/packages/test/b/versions"] as { items: object[] }).items.push(idelPackage("@test/b", "1.1.0"));
    (pages["/v1/packages/test/a/versions"] as { items: object[] }).items.push(
      idelPackage("@test/a", "1.4.0", { dependencies: { "@test/b": "^1.0.0" } }),
    );
    expect((await idel("update", "@test/a", ...registry())).result.updated).toEqual([
      { name: "@test/a", from: "1.2.0", to: "1.4.0" },
    ]);
    expect((await idel("update", ...registry())).result.updated).toEqual([
      { name: "@test/b", from: "1.0.0", to: "1.1.0" },
    ]);
  });

  it("flags a locked version that was withdrawn", async () => {
    await idel("resolve", ...registry());
    (pages["/v1/packages/test/a/versions"] as { items: object[] }).items = [
      idelPackage("@test/a", "1.2.0", { lifecycle: "yanked" }),
    ];
    expect((await idel("outdated", ...registry())).result.dependencies[0]).toMatchObject({ status: "withdrawn" });
  });
});
