# IDEL static project presence

Canonical host: `https://idel.openat.nextera.one/`.

```sh
node --test website/tests/*.test.mjs
node website/build.mjs
python3 -m http.server 8080 --directory dist/presence
```

Node.js 22.3+ builds the website without installing runtime dependencies. The
output contains complete static documentation, project metadata, preview release
links, and a deterministic ZIP of three synthetic pilot files. It includes no
runtime server, web terminal assets, API bearer, command-execution endpoint, or
provider credentials. The existing local CLI/UI continues to work independently.

Runtime-only builds explicitly label the `/adapters/` catalog as absent. The
production artifact combines the runtime site with the separate adapter site:

```sh
# In the sibling openexecution checkout, build the reviewed adapter-site commit.
node ../openexecution/website/build.mjs
node website/build.mjs --adapters-dir ../openexecution/build/website
```

Before composing, update `adapters-source.json` to the reviewed immutable
adapter-site commit, original audited catalog-source commit, exact artifact
manifest SHA-256, and explicit sorted file allowlist. The adapter builder records
both source and site commits in its manifest. Composition rejects a changed
manifest, wrong commits, extra declared files, bad file checksums, paths escaping
the artifact, symlinks, and oversized/nonregular files. Only manifest-declared
allowed files are copied under `/adapters/`; unrelated sibling files are ignored.
`composition.json` retains the pins in the combined artifact. Do not copy a
whole sibling checkout or run an adapter as part of deployment.

| Route | Content |
| --- | --- |
| `/` | Project overview and local execution boundary |
| `/spec/` | Current implementation README with working heading anchors |
| `/terminal/`, `/terminal/opp.json` | Public runtime's local terminal interfaces and their own OPP record |
| `/shield/`, `/shield/opp.json` | Concise experimental Shield overview, restricted source access and unconfirmed license |
| `/downloads/` | GitHub preview release links and source release notes |
| `/idel/pilot/`, `/pilot/` | Participant guide and synthetic practice ZIP |
| `/pilot/facilitator/` | Session plan with no invented participant results |
| `/pilot/feedback/` | Feedback form guidance |
| `/pilot/rehearsal/` | Recorded engineering rehearsal and limits |
| `/history/` | Source and desktop release scope |
| `/license/` | Runtime MIT license and Marked renderer notice |
| `/adapters/` | Separately built adapter catalog when composed |
| `/opp.json` | OPP 0.3 runtime project record |

Serve `dist/presence` with directory indexes and normal slash redirects preserving
query strings. `/idel/pilot` remains reachable by this directory redirect. The
combined sitemap includes the mounted adapter reference/history/license pages.
DNS, HTTPS, and old-domain retirement are separate deployment actions.

The record uses source version v1.1.0, experimental maturity supported by the
repository’s preview status, MIT software scope, and no inferred project release
date. Preview desktop tags are separate from the source package version. The
project record is marked published after public HTTPS and content verification.
This records website availability, not a stable software release. Validate
against the current sibling OPP checkout:

```sh
node ../opp/scripts/validate-project.mjs --require-version 0.3 website/opp.json
```

The website renderer is Marked under its upstream MIT license; the notice is
included in the output. Runtime endpoints, the adapter-store default URL, package
publishing, installer generation, and firewall execution remain outside this
static-site build.

The Terminal and Shield records describe distinct tools below this host. They
leave independent release versions and dates unspecified. Terminal refers to
the public OpenExecution runtime interfaces. The IDEL OS native UI package has
a separate scope. Shield's record has `license: null`; this public overview
contains a concise authored project description. Shield's private implementation,
license status and repository access remain with its source project. The parent
runtime and adapter catalog records retain their original bytes. A record's
`deployment_status: published` is an intended publication state; deploy the
overview and verify HTTPS before advertising the new record in the directory.

## Appearance controls

All current documentation pages use native CSS controls: light by default,
explicit dark mode and reading mode, with no executable appearance controller
or persistent storage. Core text is readable without JavaScript. Mutable
stylesheet links carry content hashes. Old controller files remain available
for cached pages and are not referenced by the current documentation.
