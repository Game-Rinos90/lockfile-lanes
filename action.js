import { appendFileSync, readFileSync } from 'node:fs';
import { analyze, exitCode } from './src/lanes.js';
import { readRevision } from './src/io.js';
import { format, summary } from './src/format.js';

const env = process.env;
function run() {
  const path = env.INPUT_PATH || 'package-lock.json';
  let baseRef = env.INPUT_BASE;
  if (!baseRef && env.GITHUB_EVENT_NAME === 'pull_request' && env.GITHUB_EVENT_PATH) {
    baseRef = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).pull_request?.base?.sha;
  }
  if (!baseRef) throw new Error('Provide a base revision or use a pull_request trigger.');
  const targets = env.INPUT_TARGETS?.trim() ? env.INPUT_TARGETS.split(',').map(t => t.trim()) : [];
  const base = readRevision(baseRef, path);
  const head = readRevision(env.INPUT_HEAD || 'HEAD', path);
  const report = analyze(head, { base, targets });
  const result = exitCode(report, env.INPUT_POLICY || 'loss');
  console.log(summary(report));
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, format(report, 'markdown') + '\n');
  if (env.GITHUB_OUTPUT) {
    for (const key of ['lost', 'restored', 'existing']) {
      appendFileSync(env.GITHUB_OUTPUT, key + '=' + report.counts[key] + '\n');
    }
  }
  if (result) console.error('::error::Platform dependency policy failed. Review the job summary.');
  return result;
}

try { process.exitCode = run(); }
catch (error) {
  console.error('::error::' + error.message.replaceAll('%', '%25').replace(/[\r\n]/g, ' '));
  process.exitCode = 2;
}
