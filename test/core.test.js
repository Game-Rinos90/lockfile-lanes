import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, exitCode, parseLock, platformLabel } from '../src/lanes.js';
import { format } from '../src/format.js';

const fixture = file => parseLock(readFileSync(new URL('../examples/' + file + '.json', import.meta.url), 'utf8'));
const base = fixture('base');
const candidate = fixture('candidate');
const name = '@demo/native-linux-x64-musl';
const path = 'node_modules/' + name;
const pin = '1.0.0';
const entry = { version: pin, os: ['linux'], cpu: ['x64'], libc: ['musl'] };
const parent = { version: '2.0.0', optionalDependencies: { [name]: pin } };
const lock = packages => ({ lockfileVersion: 3, packages: { '': {}, ...packages } });
const empty = lock({});
const full = lock({ 'node_modules/tool': parent, [path]: entry });
const gap = lock({ 'node_modules/tool': parent });

test('demo separates new losses from a pre-existing gap and reports stable paths', () => {
  const report = analyze(candidate, { base });
  assert.deepEqual(report.counts, { lost: 3, existing: 1, new: 0, restored: 0, gap: 0, ok: 3, unknown: 0 });
  assert.equal(report.rows.find(r => r.status === 'existing').dependency, '@esbuild/darwin-arm64');
  assert.equal(exitCode(report), 1);
  assert.equal(exitCode(report, 'never'), 0);
  assert.equal(analyze(base, { base: candidate }).counts.restored, 3);
});

test('default diff policy does not block existing or newly introduced unresolved declarations', () => {
  const existing = analyze(gap, { base: gap });
  const added = analyze(gap, { base: empty });
  assert.equal(existing.counts.existing, 1);
  assert.equal(added.counts.new, 1);
  for (const r of [existing, added]) {
    assert.equal(exitCode(r), 0);
    assert.equal(exitCode(r, 'gap'), 1);
  }
  assert.equal(analyze(empty, { base: full }).counts.lost, 0);
});

test('single-file scans check all gaps and reject a baseless loss policy', () => {
  const scan = analyze(candidate);
  assert.equal(scan.counts.gap, 4);
  assert.equal(exitCode(scan), 1);
  assert.throws(() => exitCode(scan, 'loss'));
  assert.throws(() => exitCode(scan, 'bad'));
  assert.equal(exitCode(analyze(full)), 0);
});

test('uses npm v2 packages, including root declarations and constraints from the base', () => {
  const old = { lockfileVersion: 2, packages: { '': { optionalDependencies: { widget: '^1' } },
    'node_modules/widget': { os: 'darwin' } }, dependencies: { widget: {} } };
  const cur = structuredClone(old);
  delete cur.packages['node_modules/widget'];
  const r = analyze(cur, { base: old });
  assert.equal(r.counts.lost, 1);
  assert.equal(r.rows[0].platform.sources.os, 'base');
  assert.equal(r.rows[0].parent, '(root)');
  assert.equal(analyze(cur).ignored, 1);
});

test('scoped and nested parents resolve the nearest version, even if an outer pin is correct', () => {
  const root = 'node_modules/@owner/host';
  const inner = root + '/node_modules/@scope/tool';
  const p = { [inner]: parent, [path]: entry, [root + '/' + path]: { version: '1.1.0' } };
  const r = analyze(lock(p), { base: lock({ [inner]: parent, [path]: entry }) });
  assert.equal(r.counts.lost, 1);
  assert.equal(r.rows[0].current.state, 'mismatch');
  assert.equal(r.rows[0].current.location, root + '/' + path);
  assert.equal(r.rows[0].before.location, path);
  assert.equal(r.rows[0].parent, '@scope/tool');
  assert.equal(analyze(lock({ ...p, [inner + '/' + path]: entry })).counts.ok, 1);
});

test('a similarly named package in a sibling tree cannot satisfy this parent', () => {
  const r = analyze(lock({ 'node_modules/a': parent, ['node_modules/b/' + path]: entry }));
  assert.equal(r.counts.gap, 1);
});

test('follows simple workspace links and marks dangling links unknown', () => {
  const p = { 'packages/app': parent, [path]: { link: true, resolved: './packages/binary' } };
  assert.equal(analyze(lock(p)).counts.unknown, 1);
  const target = lock({ ...p, 'packages/binary': entry });
  assert.equal(analyze(target).counts.ok, 1);
  assert.equal(analyze(lock(p), { base: target }).counts.unknown, 1);
  assert.equal(analyze(lock({ ...p, 'packages/binary': { link: true, resolved: path } })).counts.unknown, 1);
});

test('no change is invented when a parent moves or is replaced', () => {
  assert.equal(analyze(lock({ 'node_modules/moved': parent }), { base: full }).counts.new, 1);
  const alias = lock({ 'node_modules/tool': { ...parent, name: 'other' } });
  assert.equal(analyze(alias, { base: full }).counts.new, 1);
});

test('version comparisons are conservative about ranges, build metadata and unknown values', () => {
  for (const [spec, version, status] of [
    ['v1.0.0', '1.0.0+build', 'ok'], ['1.0.0-beta.1', '1.0.0', 'gap'],
    ['^3', '1.0.0', 'ok'], ['1.0.0', undefined, 'unknown'], ['1.0.0', 'file:foo', 'unknown']
  ]) {
    const file = lock({ '': { optionalDependencies: { [name]: spec } }, [path]: { version } });
    assert.equal(analyze(file).rows[0].status, status);
  }
});

test('supported target syntax, negative metadata and inferred libc', () => {
  assert.equal(analyze(gap, { targets: ['linux-x64-gnu'] }).rows.length, 0);
  assert.equal(analyze(gap, { targets: ['win32', 'linux-x64-musl'] }).rows.length, 1);
  assert.equal(analyze(gap, { targets: ['linux'] }).rows.length, 1);
  const p = { '': { optionalDependencies: { addon: '*' } }, 'node_modules/addon': { os: ['!darwin'], cpu: ['x64', 'arm64'] } };
  assert.equal(analyze(lock(p), { targets: ['darwin'] }).filtered, 1);
  assert.equal(analyze(lock(p), { targets: ['linux-arm64'] }).filtered, 0);
  assert.equal(analyze(lock(p), { targets: ['linux-arm'] }).filtered, 1);
  for (const t of ['not-real', 'linux-foo', 'linux-x64-g', 'darwin-arm64-musl', 'linux-', '', 5]) {
    assert.throws(() => analyze(full, { targets: [t] }));
  }
});

test('recognizes common naming conventions only when both OS and CPU can be identified', () => {
  const optionalDependencies = { '@img/sharp-linuxmusl-arm64': '1', 'foo-linux-arm-gnueabihf': '1',
    '@x/bar-win32-x64-msvc': '1', generic: '1', 'linux-utils': '1' };
  const report = analyze(lock({ '': { optionalDependencies } }));
  assert.equal(report.ignored, 2);
  assert.deepEqual(report.rows.map(r => platformLabel(r.platform)).sort(), ['linux-arm-glibc', 'linux-arm64-musl', 'win32-x64']);
  assert.ok(report.rows.every(r => r.platform.sources.os === 'name'));
});

test('metadata overrides misleading OS tokens and never borrows a conflicting libc from the name', () => {
  const r = analyze(lock({ '': parent, [path]: { version: pin, os: ['darwin'], cpu: ['arm64'] } }));
  assert.equal(platformLabel(r.rows[0].platform), 'darwin-arm64');
  assert.equal(r.rows[0].platform.sources.cpu, 'candidate');
});

test('malformed lockfiles fail clearly, BOM accepted, raw JSON errors redacted', () => {
  assert.deepEqual(parseLock('\uFEFF{}'), {});
  assert.throws(() => parseLock('{"private-registry-secret":!}'), e => !e.message.includes('secret'));
  assert.throws(() => parseLock(null));
  for (const bad of [null, [], {}, { lockfileVersion: 1 }, { lockfileVersion: 3, packages: {} },
    lock({ a: null }), lock({ a: { os: [1] } }), lock({ a: { optionalDependencies: [] } }),
    lock({ a: { optionalDependencies: { abc: false } } }), lock({ ['a/'.repeat(150)]: {} })]) {
    assert.throws(() => analyze(bad));
    assert.throws(() => analyze(full, { base: bad }));
  }
});

test('output omits raw dependency specs and package sources, neutralizes table and control text', () => {
  const secret = 'https://secret.example/private';
  const item = lock({ 'node_modules/a\n::error:: <script>|': {
    resolved: secret, optionalDependencies: { [name]: secret }
  } });
  const report = analyze(item);
  assert.ok(!format(report, 'json').includes('secret'));
  assert.ok(!format(report, 'text').includes('\n::error::'));
  assert.ok(!format(report, 'markdown').includes('<script>'));
  assert.throws(() => format(report, 'unknown'));
  assert.equal(JSON.parse(format(report, 'json')).counts.gap, 1);
});

test('unusual JSON keys do not alter prototypes or become ghost dependencies', () => {
  const data = parseLock('{"lockfileVersion":3,"packages":{"__proto__":{"optionalDependencies":{"constructor":"1.0.0"}}}}');
  assert.equal(analyze(data).ignored, 1);
  assert.equal({}.optionalDependencies, undefined);
});

test('does not mutate lockfiles and produces reproducible reports', () => {
  const snapshot = JSON.stringify(candidate);
  const r = analyze(candidate, { base });
  assert.deepEqual(analyze(structuredClone(candidate), { base }), r);
  assert.equal(JSON.stringify(candidate), snapshot);
  assert.match(format(r, 'markdown', 1), /3 more rows/);
});

test('a project name change warns without leaking either root name or suppressing evidence', () => {
  const warned = analyze({ ...gap, name: 'private-a' }, { base: { ...full, name: 'private-b' } });
  assert.equal(warned.counts.lost, 1);
  assert.match(format(warned), /names differ/);
  assert.doesNotMatch(format(warned, 'json'), /private-[ab]/);
  assert.deepEqual(analyze(gap, { base: full }).warnings, []);
});
