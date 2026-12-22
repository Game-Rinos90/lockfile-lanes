import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'bin/lanes.js');
const action = join(root, 'action.js');
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(GIT_|INPUT_|GITHUB_)/i.test(key)) delete env[key];
}
const run = (args, cwd = root, more = {}) => spawnSync(process.execPath, args, {
  encoding: 'utf8', cwd, windowsHide: true, env: { ...env, ...more }
});

test('CLI demo, JSON and Markdown modes, exit policies and targets', () => {
  const cmd = [cli, 'examples/candidate.json', '--base', 'examples/base.json'];
  const result = run([...cmd, '--format', 'json']);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).counts.lost, 3);
  assert.equal(run([...cmd, '--target', 'win32-x64']).status, 0);
  assert.equal(run([...cmd, '--target', 'win32-x64,linux', '--target', 'darwin']).status, 1);
  const md = run([...cmd, '--format', 'markdown', '--fail-on', 'never']);
  assert.equal(md.status, 0);
  assert.match(md.stdout, /## Lockfile Lanes/);
  assert.equal(run([cli]).status, 0);
  assert.match(run([cli, '--help']).stdout, /--git-base/);
  assert.match(run([cli, '-v']).stdout, /^\d+\.\d+\.\d+/);
});

test('CLI errors use exit 2, no stack traces and no report on stdout', () => {
  for (const args of [['--no-such-option'], ['missing.file'], ['examples'], ['--format', 'xml'],
    ['a', 'b'], ['package.json'], ['--base', 'x', '--git-base', 'HEAD'], ['--fail-on', 'loss']]) {
    const result = run([cli, ...args]);
    assert.equal(result.status, 2, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^lockfile-lanes: /);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  }
});

test('real Git history, nested path with spaces, working copy, and PR action summaries', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'lanes-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true }).trim();
  git('init', '--quiet');
  git('config', 'user.name', 'Local test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.autocrlf', 'false');
  const dir = join(cwd, 'demo app');
  const path = 'demo app/package-lock.json';
  mkdirSync(dir);
  const commit = message => {
    git('add', path);
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  copyFileSync(join(root, 'examples/base.json'), join(cwd, path));
  const sha = commit('base');
  copyFileSync(join(root, 'examples/candidate.json'), join(cwd, path));
  const diff = run([cli, '--git-base', 'HEAD'], dir);
  assert.equal(diff.status, 1, diff.stderr);
  assert.match(diff.stdout, /3 lost/);
  // On Windows runners tmpdir() may include a short user directory such as
  // RUNNER~1. Both relative and absolute paths must match Git's long paths.
  const absolute = run([cli, '--git-base', 'HEAD', join(cwd, path)], dir);
  assert.equal(absolute.status, diff.status, absolute.stderr);
  assert.equal(absolute.stdout, diff.stdout);
  const relative = run([cli, '--git-base', 'HEAD', '../' + path], dir);
  assert.equal(relative.stdout, diff.stdout, relative.stderr);
  assert.equal(run([cli, '--git-base', 'no-such-ref', path], cwd).status, 2);
  assert.equal(run([cli, '--git-base=--help', path], cwd).status, 2);
  assert.equal(run([cli, '--git-base', 'HEAD', '../outside.json'], cwd).status, 2);
  const pruned = commit('prune');
  const exact = run([cli, '--git-base', sha, '--git-head', pruned, '--target', 'linux-x64-musl'], dir);
  assert.equal(exact.status, 1, exact.stderr);
  assert.match(exact.stdout, /2 lost/);
  const history = run([cli, '--history', '5', '--format', 'json'], dir);
  assert.equal(history.status, 0, history.stderr);
  const log = JSON.parse(history.stdout).changes;
  assert.equal(log.length, 1);
  assert.equal(log[0].head, pruned);
  assert.equal(log[0].base, sha);
  assert.equal(log[0].counts.lost, 3);
  assert.equal(run([cli, '--history', '101'], dir).status, 2);
  assert.equal(run([cli, '--history', '5', '--git-base', 'HEAD'], dir).status, 2);
  writeFileSync(join(cwd, path), 'invalid working copy ignored by the action');
  const event = join(cwd, 'event.json');
  writeFileSync(event, JSON.stringify({ pull_request: { base: { sha } } }));
  const options = {
    INPUT_PATH: path, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event,
    GITHUB_OUTPUT: join(cwd, 'out'), GITHUB_STEP_SUMMARY: join(cwd, 'summary')
  };
  const failed = run([action], cwd, options);
  assert.equal(failed.status, 1, failed.stderr);
  assert.equal(readFileSync(options.GITHUB_OUTPUT, 'utf8'), 'lost=3\nrestored=0\nexisting=1\n');
  assert.match(readFileSync(options.GITHUB_STEP_SUMMARY, 'utf8'), /@rollup\/rollup-linux-x64-musl/);
  const filtered = run([action], cwd, { ...options, INPUT_TARGETS: 'win32-x64' });
  assert.equal(filtered.status, 0, filtered.stderr);
  const reverse = run([action], cwd, { INPUT_PATH: path, INPUT_BASE: 'HEAD', INPUT_HEAD: sha });
  assert.equal(reverse.status, 0, reverse.stderr);
  assert.match(reverse.stdout, /3 restored/);
  assert.equal(run([action], cwd).status, 2);
  git('add', path);
  git('rm', '--cached', '-f', path);
  git('commit', '-qm', 'delete lockfile');
  copyFileSync(join(root, 'examples/candidate.json'), join(cwd, path));
  commit('independent history');
  const boundary = run([cli, '--history', '6'], dir);
  assert.equal(boundary.status, 0, boundary.stderr);
  assert.match(boundary.stdout, /Comparisons: 0/);
});
