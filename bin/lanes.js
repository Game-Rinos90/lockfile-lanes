#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { analyze, exitCode } from '../src/lanes.js';
import { readLock, readRevision, snapshots } from '../src/io.js';
import { format } from '../src/format.js';

const help = [
  'Usage: lockfile-lanes [candidate.json] [options]',
  '',
  'Default file: package-lock.json. No project install required.',
  '  --base FILE         Compare with a baseline lockfile',
  '  --git-base REF      Read the same path from a local Git revision',
  '  --git-head REF      Read the candidate from a local Git revision',
  '  --history N         Trace up to N committed changes (1-100, report only)',
  '  --target TARGET     os[-cpu[-libc]], repeat or comma-separate',
  '  --format STYLE      text (default), markdown, json',
  '  --fail-on POLICY    loss (default with base), gap (default for scans), never',
  '  --version, -v       Print version',
  '  --help, -h          Show help',
  '',
  'Exit: 0 pass, 1 policy failed, 2 invalid input or usage.',
  'Example: lockfile-lanes --git-base HEAD --target linux-x64-musl'
].join('\n');

function trace(file, values, targets) {
  const style = values.format || 'text';
  if (!['text', 'markdown', 'json'].includes(style)) throw new Error('Use format text, markdown or json.');
  if (['base', 'git-base', 'git-head', 'fail-on'].some(k => values[k] !== undefined)) {
    throw new Error('History reads committed changes only. Omit base, head and fail-on flags.');
  }
  const changes = [];
  let head;
  for (const snapshot of snapshots(file, Number(values.history))) {
    if (head) {
      const { counts, rows } = analyze(head.lock, { base: snapshot.lock, targets });
      const sample = rows.find(row => row.status === 'lost') || rows.find(row => row.status === 'restored');
      changes.push({ head: head.sha, base: snapshot.sha, counts, example: sample?.dependency ?? null });
    }
    head = snapshot;
  }
  if (!head) throw new Error('Lockfile is absent from the latest matching commit.');
  if (style === 'json') console.log(JSON.stringify({ schemaVersion: 1, mode: 'history', changes }, null, 2));
  else {
    if (style === 'markdown') console.log('## Lockfile Lanes / history\n');
    console.log('First-parent history, newest first. Comparisons: ' + changes.length);
    for (const c of changes) {
      const example = c.example?.replace(/[^a-zA-Z0-9_@./-]/g, '?') ?? '';
      console.log('-', c.head.slice(0, 12), 'from', c.base.slice(0, 12), '|', c.counts.lost, 'lost |',
        c.counts.restored, 'restored |', c.counts.new, 'new |', example);
    }
  }
  return 0;
}

function main() {
  const { values, positionals } = parseArgs({
    options: {
      base: { type: 'string' }, 'git-base': { type: 'string' },
      'git-head': { type: 'string' }, history: { type: 'string' },
      target: { type: 'string', multiple: true }, format: { type: 'string' },
      'fail-on': { type: 'string' }, help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' }
    }, allowPositionals: true
  });
  if (values.help) { console.log(help); return 0; }
  if (values.version) {
    console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
    return 0;
  }
  if (positionals.length > 1 || (values.base !== undefined && values['git-base'] !== undefined)) {
    throw new Error('Use one candidate and at most one base. See --help.');
  }
  const file = positionals[0] ?? 'package-lock.json';
  const targets = values.target?.flatMap(t => t.split(','));
  if (values.history !== undefined) return trace(file, values, targets);
  let base;
  if (values.base !== undefined) base = readLock(values.base);
  if (values['git-base'] !== undefined) base = readRevision(values['git-base'], file);
  const candidate = values['git-head'] === undefined ? readLock(file) : readRevision(values['git-head'], file);
  const report = analyze(candidate, { base, targets });
  const result = exitCode(report, values['fail-on']);
  console.log(format(report, values.format));
  return result;
}

try { process.exitCode = main(); }
catch (error) {
  console.error('lockfile-lanes: ' + error.message.replace(/[\x00-\x1f\x7f-\x9f]/g, ' '));
  process.exitCode = 2;
}
