# Contributing

Useful reports include a pair of small lockfile excerpts that produce a wrong result, a platform naming rule the analyzer misses, or a case where npm resolves a different nested package.

1. Remove private names, registry URLs, credentials and unrelated entries. Keep the parent path, declaration, target package paths, versions and platform constraints.
2. Describe the affected OS, CPU, libc, Node and npm versions. State what happened in a clean checkout and how you checked it.
3. For code changes, add a failing regression test to `test/`. Prefer a synthetic example over a copied production lockfile. Keep the analyzer pure and shared across CLI, Action and browser.
4. Use Node.js 22+ and Git. Run `npm run build` and `npm test`. Commit the regenerated `docs/lockfile-lanes.html` when the core, examples or UI change. The repository has no install step.
5. For a history or resolution change, run `npm run verify:cases` if network access is available. This downloads only the public lockfiles in `scripts/cases.json`.

For review, explain what changed, how you verified it and any trade-off in false positives or missed cases. Do not include personal data or private lockfiles in public issues. Contributions are under the repository's MIT license.
