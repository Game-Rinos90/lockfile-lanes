# Reproducing the checks

These are historical compatibility tests. The repositories are examples from public Git history. Their inclusion says nothing about adoption, endorsement or the current state of their main branches.

## Public lockfile pairs

Run `npm run verify:cases` from the repository root with Node.js 22+ and network access. The command retrieves ten public JSON files by immutable Git revision, verifies each SHA-256 digest and analyzes the pair in each direction. Revision IDs, paths, digests and expected counts are in [the case manifest](../scripts/cases.json). It does not install dependencies or execute code from those projects.

| Public change | Observed losses at introduction | Restored in the cited change |
| --- | ---: | ---: |
| [Security4Media/c2pa-video-player#26](https://github.com/Security4Media/c2pa-video-player/pull/26) | [79](https://github.com/Security4Media/c2pa-video-player/commit/1764690c37830bbbedc96d49e43e74e602b156ff) | 79 |
| [Klimatbyran/frontend#631](https://github.com/Klimatbyran/frontend/pull/631) | [64](https://github.com/Klimatbyran/frontend/commit/6423d63a913ea0d0ce9b67f5b4dc1adacaead3f0) | 64 |
| [hckr-tools/hckr-tools-browser-extension#12](https://github.com/hckr-tools/hckr-tools-browser-extension/pull/12) | No earlier complete snapshot tested | 50 |
| [paulbreuler/limps#31](https://github.com/paulbreuler/limps/pull/31) | No earlier complete snapshot tested | 0 |

An edge is one optional dependency declared at a particular parent path. In the first two cases the test compares **the exact sets** of parent paths and dependency names lost relative to the preceding commit and restored by the merge. Counts alone would miss unrelated additions.

The last case is a control. The compared root lockfiles have 53 detected platform edges present on both sides. A pull request title alone cannot establish what changed. The analyzer cannot diagnose unrelated build issues or another file in the same repository.

The cases were selected because the projects reported Rollup-related lockfile changes. This is a regression suite, not a random sample or an estimate of prevalence.

## npm check in an isolated directory

The following reproduction was checked on Windows with Node.js 24.11.1 and npm 11.6.2. It simulates a pruned record by removing one key from a generated lockfile. It does not attempt to trigger the original npm pruning bug. It requires registry access and does not run package install scripts.

From the repository root, create a **new disposable directory**. Use an unused directory name and stop if it already exists.

```sh
mkdir lanes-repro
cd lanes-repro
node -e "require('node:fs').writeFileSync('package.json', JSON.stringify({name:'lanes-repro', version:'1.0.0', private:true, dependencies:{rollup:'4.63.1'}}), {flag:'wx'})"
npm install --package-lock-only --ignore-scripts --no-audit --no-fund
node -e "const fs=require('node:fs'); fs.copyFileSync('package-lock.json','complete.json'); const lock=JSON.parse(fs.readFileSync('complete.json')); delete lock.packages['node_modules/@rollup/rollup-linux-x64-musl']; fs.writeFileSync('package-lock.json',JSON.stringify(lock,null,2))"
node ../bin/lanes.js --base complete.json --target linux-x64-musl
npm ci --dry-run --ignore-scripts --no-audit --no-fund --include=optional --os=linux --cpu=x64 --libc=musl
```

The last two commands are expected to return exit code 1 on the tested versions. The analyzer reported one lost binding. The npm dry run reported `Missing: @rollup/rollup-linux-x64-musl@4.63.1 from lock file`.

Restore the file in this disposable directory only and run the same checks.

```sh
node -e "require('node:fs').copyFileSync('complete.json','package-lock.json')"
node ../bin/lanes.js --base complete.json --target linux-x64-musl
npm ci --dry-run --ignore-scripts --no-audit --no-fund --include=optional --os=linux --cpu=x64 --libc=musl
```

Both commands returned 0 with the complete file. This tests npm's consistency check with target options. It does not execute a native binary on Alpine or predict what all npm versions will do.
