# Lockfile Lanes

[![Tests](https://github.com/Game-Rinos90/lockfile-lanes/actions/workflows/ci.yml/badge.svg)](https://github.com/Game-Rinos90/lockfile-lanes/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-2045be.svg)](LICENSE)

**Find the commit that dropped a native npm dependency.** Compare two lockfiles before installation, trace changes through Git, or review a pull request in CI. The analyzer needs no third-party packages, registry access or project scripts.

Suppose a developer refreshes a lockfile on Windows. The Rollup entry still asks for its Linux musl package, but the corresponding record disappears. The local build may work while a container build fails. This class of issue is documented in [npm/cli#4828](https://github.com/npm/cli/issues/4828) and [npm/cli#7961](https://github.com/npm/cli/issues/7961).

Lockfile Lanes checks each declaration from its parent's location. It distinguishes a **lost** resolution from an **existing** gap, so teams can block regressions without first cleaning up every older lockfile issue.

## Try it in a minute

**In a browser** — [Open the standalone HTML file on GitHub](docs/lockfile-lanes.html), click **Download raw file** and open the downloaded file locally. Choose a candidate and optionally a base. The example is interactive. Filter by platform, expand a row to inspect evidence or swap files to see a repair. Processing stays in the tab.

**In a terminal** — use Node.js 22+ and Git. No install or build step is required.

```sh
git clone https://github.com/Game-Rinos90/lockfile-lanes.git
cd lockfile-lanes
npm run demo
```

The small [example files](examples) are synthetic excerpts. The candidate loses three bindings and inherits one earlier gap. The demo uses `--fail-on never`.

```text
7 platform edges  ·  3 lost  ·  1 existing  ·  3 ok

  LOST      linux-x64       node_modules/esbuild  @esbuild/linux-x64               missing
  LOST      darwin-arm64    node_modules/rollup   @rollup/rollup-darwin-arm64      missing
  LOST      linux-x64-musl  node_modules/rollup   @rollup/rollup-linux-x64-musl    missing
  EXISTING  darwin-arm64    node_modules/esbuild  @esbuild/darwin-arm64             missing
```

## Review a project

From a project next to this checkout, use the following commands. The default candidate path is `package-lock.json`. Supply a relative path for a nested lockfile or `npm-shrinkwrap.json`.

```sh
# Check the working copy against its committed version.
node ../lockfile-lanes/bin/lanes.js --git-base HEAD

# Find the revisions where bindings disappeared or came back.
node ../lockfile-lanes/bin/lanes.js --history 20 --target linux-x64-musl

# Review both committed snapshots without checking either out.
node ../lockfile-lanes/bin/lanes.js --git-base HEAD~1 --git-head HEAD

# Compare files copied from two machines.
node ../lockfile-lanes/bin/lanes.js next.json --base previous.json --format json

# Check a single file across the specified targets.
node ../lockfile-lanes/bin/lanes.js app/package-lock.json --target win32-x64,darwin-arm64
```

`--history N` reports up to 100 comparisons, newest first, between successive local first-parent changes to the given path on HEAD. It ignores uncommitted changes, stops at a deletion boundary and does not follow renames. A shallow clone limits the history. Use the printed base and head identifiers with `--git-base` and `--git-head` for details.

### Read the result

An edge is one parent's declaration of one optional dependency. Two nested versions of a tool can declare the same binary and count separately.

| Status | Meaning |
| --- | --- |
| `lost` | Previously present, now missing or at a different version from the exact pin |
| `existing` | Missing or mismatched on both sides |
| `new` | A gap with no comparable declaration in the base |
| `restored` | Previously missing or mismatched, now present |
| `gap` | Missing or mismatched in a single-file scan |
| `ok` | Present with no detected exact-pin mismatch |
| `unknown` | Inconclusive, for example a dangling workspace link |

The default comparison fails only on `lost`. A single-file scan fails on all detected gaps. Override with `--fail-on gap`, `--fail-on loss` (comparisons only) or `--fail-on never`. History is report-only. Exit codes are `0` for success, `1` for a policy finding and `2` for usage or input errors. Use `--format text`, `markdown` or `json`. Only JSON includes every row, matched locations, exact pins and per-field platform evidence.

A CLI target is an OS, optionally followed by CPU and Linux libc. `linux-x64` includes both libc variants, `gnu` aliases `glibc` and a missing constraint acts as a wildcard. Multiple targets form a union. The browser dropdown filters exact displayed platform labels. Browser export always includes the full report.

## Add a pull request check

This example uses the pull request's base SHA and the checked-out merge commit. Both Git objects must be available. The action reads committed blobs, so it can run before installing project dependencies. For production workflows, replace `@main` with a reviewed full commit SHA.

```yaml
name: Review native dependencies
on:
  pull_request:
    paths:
      - package-lock.json
permissions:
  contents: read
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: Game-Rinos90/lockfile-lanes@main
        with:
          path: package-lock.json
          policy: loss
          targets: linux-x64-musl,linux-x64-glibc,win32-x64,darwin-arm64
```

Omit `targets` to review all platforms. For other triggers supply `base` explicitly. `head` defaults to HEAD. The job summary shows up to 50 non-OK rows. Outputs are `lost`, `existing` and `restored`. Use a single-file scan instead if the lockfile is brand new.

## How it works and where it stops

- The analyzer reads the [npm lockfile v2/v3 packages map](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/). For each optional declaration it looks for the nearest installed path up the directory tree, including nested packages, scoped packages and simple workspace links.
- A comparison pairs the same parent location, parent name and optional dependency key. A move may yield a new gap. Removed declarations are ignored. A vendor intentionally discontinuing a platform is outside the check.
- Platform constraints come from the candidate, then the base, then recognizable OS/CPU tokens in package names. Name hints can be wrong. Missing entries with no platform evidence are counted as ignored. Check the JSON `platform.sources` field.
- Only simple exact version pins are checked. Ranges, aliases, overrides, platform support, install scripts and runtime loading require independent verification. An optional package can be absent by design. A mismatched pin can reflect an intentional override. The tool does not simulate npm or prove a build will fail.
- The parser accepts UTF-8 JSON files up to 32 MiB, 150,000 package entries and 100,000 optional declarations. It ignores the legacy v2 `dependencies` tree. Only run Git mode inside a repository you trust. Reports can include private package names and paths.

If a loss is unexpected, start in a **separate clean checkout** using your team's npm version and configuration. Run `npm install --package-lock-only --ignore-scripts`, review all changes and recheck the lockfile. Verify with `npm ci` and project tests on affected runners for trusted code. Avoid deleting a lockfile as a first step since that can upgrade unrelated packages.

## Evidence and development

[Reproduce historical regressions and an npm dry run](docs/evidence.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

```sh
npm test
npm run build
npm run verify:cases
```

Tests and the standalone build run offline. The last command is an **opt-in network test** that retrieves pinned public JSON files and verifies their hashes. No third-party project code runs.

The JavaScript API exports `parseLock`, `analyze`, `exitCode` and `platformLabel`. [TypeScript declarations](src/lanes.d.ts) describe the report.

```js
import { readFileSync } from 'node:fs';
import { analyze, parseLock } from './src/lanes.js';

const read = file => parseLock(readFileSync(file, 'utf8'));
const report = analyze(read('examples/candidate.json'), {
  base: read('examples/base.json'),
  targets: ['linux-x64-musl']
});
console.log(report.rows.filter(row => row.status === 'lost'));
```

The initial implementation was developed with assistance from OpenAI Codex.
