/**
 * Read-only version lookups against package repositories.
 *
 * These answer one question, "which versions exist?", for `idel outdated` and
 * `idel update`. Nothing is downloaded or executed, and no credentials are sent.
 */

import { compareVersions, PackageRegistryClient } from "@openexecution/package/toolchain";

export interface AvailableVersions {
  /** Every version that can still be installed. */
  versions: string[];
  /** The version the repository itself recommends, when it says so. */
  latest?: string;
  /** Content digests by version, for repositories that publish them. */
  digests?: Map<string, string>;
}

export interface VersionedCoordinate {
  /** Repository kind that serves the package, e.g. `npm`. */
  kind: string;
  /** Path of the package inside its repository, e.g. `@scope/name`. */
  name: string;
  version: string;
  /** The same coordinate with another version. */
  withVersion(version: string, digest?: string): string;
  /** Where to look when the coordinate names its own registry. */
  endpoint?: string;
}

export interface Repository {
  kind: string;
  endpoint: string;
}

/** Endpoints for the names `idel add` assigns when a project has no catalog entry. */
const DEFAULT_REPOSITORIES: Record<string, Repository> = {
  npmjs: { kind: "npm", endpoint: "https://registry.npmjs.org" },
  "maven-central": { kind: "maven", endpoint: "https://repo.maven.apache.org/maven2" },
  pypi: { kind: "pypi", endpoint: "https://pypi.org/simple" },
  "crates-io": { kind: "cargo", endpoint: "https://index.crates.io" },
};

export function defaultRepositoryFor(name: string): Repository | undefined {
  return DEFAULT_REPOSITORIES[name];
}

/** Split a coordinate into name and version, or `undefined` when it has no version to move. */
export function parseCoordinate(coordinate: string): VersionedCoordinate | undefined {
  const purl = /^(pkg:([a-z0-9.+-]+)\/([^?#]+))@([^@?#/]+)([?#].*)?$/u.exec(coordinate);
  if (purl) {
    const [, prefix, kind, name, version, suffix = ""] = purl;
    return {
      kind: kind!,
      name: decodeURIComponent(name!),
      version: decodeURIComponent(version!),
      withVersion: (next) => `${prefix}@${encodeURIComponent(next)}${suffix}`,
    };
  }
  const idel = /^(idel:\/\/([^/]+)\/(@[a-z0-9-]+\/[a-z0-9-]+))@([^#]+)(#sha256:[0-9a-f]{64})?$/u.exec(coordinate);
  if (idel) {
    const [, prefix, host, name, version, digest] = idel;
    return {
      kind: "idel",
      name: name!,
      version: version!,
      endpoint: `${/^(?:localhost|127\.0\.0\.1)(?::|$)/u.test(host!) ? "http" : "https"}://${host}`,
      withVersion: (next, nextDigest) =>
        `${prefix}@${next}${digest && nextDigest ? `#${nextDigest}` : ""}`,
    };
  }
  return undefined;
}

/** `undefined` when this kind of repository has no built-in version lookup. */
export async function availableVersions(
  { kind, endpoint }: Repository,
  name: string,
): Promise<AvailableVersions | undefined> {
  switch (kind) {
    case "npm": {
      const listing = await getJson(joinUrl(endpoint, name.replace("/", "%2f")), "application/vnd.npm.install-v1+json");
      const versions = Object.keys(record(listing["versions"]));
      const latest = record(listing["dist-tags"])["latest"];
      return { versions, ...(typeof latest === "string" ? { latest } : {}) };
    }
    case "pypi": {
      const project = name.toLowerCase().replace(/[-_.]+/gu, "-");
      const listing = await getJson(joinUrl(endpoint, `${project}/`), "application/vnd.pypi.simple.v1+json");
      return { versions: strings(listing["versions"]) };
    }
    case "cargo": {
      const crate = name.toLowerCase();
      const directory =
        crate.length <= 2 ? `${crate.length}` :
        crate.length === 3 ? `3/${crate[0]}` :
        `${crate.slice(0, 2)}/${crate.slice(2, 4)}`;
      const lines = (await get(joinUrl(endpoint, `${directory}/${crate}`), "text/plain")).split("\n");
      const releases = lines.filter(Boolean).map((line) => record(JSON.parse(line)));
      return { versions: strings(releases.filter((release) => release["yanked"] !== true).map((r) => r["vers"])) };
    }
    case "maven": {
      const separator = name.lastIndexOf("/");
      const group = name.slice(0, separator).replaceAll(".", "/");
      const metadata = await get(
        joinUrl(endpoint, `${group}/${name.slice(separator + 1)}/maven-metadata.xml`),
        "application/xml",
      );
      return { versions: [...metadata.matchAll(/<version>\s*([^<\s]+)\s*<\/version>/gu)].map((m) => m[1]!) };
    }
    case "idel": {
      const records = (await new PackageRegistryClient(endpoint).versions(name)).filter(
        ({ lifecycle }) => lifecycle === "published" || lifecycle === "deprecated",
      );
      return {
        versions: records.map(({ version }) => version),
        digests: new Map(records.map(({ version, bundle }) => [version, bundle.digest])),
      };
    }
    default:
      return undefined;
  }
}

/** The newest stable version, and the newest one that should not break callers of `current`. */
export function newestVersions(
  current: string,
  { versions, latest }: AvailableVersions,
): { latest: string; compatible: string } {
  const candidates = versions.filter((version) => !isPrerelease(version) || version === current);
  const newest = (among: string[]) =>
    among.reduce((best, version) => (compareReleases(version, best) > 0 ? version : best), current);
  return {
    latest: latest !== undefined && compareReleases(latest, current) >= 0 ? latest : newest(candidates),
    compatible: newest(candidates.filter((version) => sameCompatibility(version, current))),
  };
}

/** Semantic order where possible; a numeric-aware order for Maven and Python versions. */
export function compareReleases(left: string, right: string): number {
  try {
    return compareVersions(left, right);
  } catch {
    const [a, b] = [releaseNumbers(left), releaseNumbers(right)];
    for (let index = 0; index < Math.max(a.length, b.length); index++) {
      const difference = (a[index] ?? 0) - (b[index] ?? 0);
      if (difference !== 0) return difference;
    }
    const stability = Number(isPrerelease(right)) - Number(isPrerelease(left));
    return stability || left.localeCompare(right, "en", { numeric: true });
  }
}

function releaseNumbers(version: string): number[] {
  return (/^v?(\d+(?:\.\d+)*)/u.exec(version)?.[1] ?? "0").split(".").map(Number);
}

/** Same major version, or same minor while the major is 0. */
function sameCompatibility(left: string, right: string): boolean {
  const [a, b] = [releaseNumbers(left), releaseNumbers(right)];
  return a[0] === b[0] && (a[0] !== 0 || (a[1] ?? 0) === (b[1] ?? 0));
}

function isPrerelease(version: string): boolean {
  const qualifier = version.replace(/^v?\d+(?:\.\d+)*/u, "").replace(/\+.*$/u, "");
  return /alpha|beta|rc|cr|dev|pre|snapshot|milestone|canary|next|(?:^|[.-])m\d|^[ab]\d/iu.test(qualifier) ||
    /^-\d/u.test(qualifier);
}

function joinUrl(endpoint: string, path: string): URL {
  const url = new URL(path, endpoint.endsWith("/") ? endpoint : `${endpoint}/`);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error(`repository ${endpoint} must use HTTPS`);
  }
  return url;
}

async function get(url: URL, accept: string): Promise<string> {
  const response = await fetch(url, { headers: { accept }, signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) throw new Error(`not found at ${url.origin}`);
  if (!response.ok) throw new Error(`${url.origin} answered HTTP ${response.status}`);
  return response.text();
}

async function getJson(url: URL, accept: string): Promise<Record<string, unknown>> {
  return record(JSON.parse(await get(url, accept)));
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
