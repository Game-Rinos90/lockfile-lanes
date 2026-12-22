// Explicit, opt-in reproducibility check. Downloads JSON only and executes no third-party code.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { analyze, parseLock } from '../src/lanes.js';

const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));

async function get(c, phase) {
  const url = 'https://raw.githubusercontent.com/' + c.repo + '/' + c[phase] + '/' + c.path;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: 'error' });
  assert.equal(response.status, 200, url);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), c[phase + 'Sha256'], url);
  return parseLock(bytes.toString('utf8'));
}

for (const c of cases) {
  const [before, after] = await Promise.all([get(c, 'before'), get(c, 'after')]);
  const forward = analyze(after, { base: before });
  const reverse = analyze(before, { base: after });
  assert.equal(forward.counts.lost, 0, c.repo);
  assert.equal(forward.counts.restored, c.restored, c.repo);
  assert.equal(reverse.counts.lost, c.restored, c.repo);
  if (c.prior) {
    const prior = await get(c, 'prior');
    const introduced = analyze(before, { base: prior });
    const ids = (report, status) => report.rows.filter(r => r.status === status)
      .map(r => JSON.stringify([r.location, r.dependency])).sort();
    assert.deepEqual(ids(introduced, 'lost'), ids(forward, 'restored'), c.repo);
    console.log(c.repo, c.before.slice(0, 10), '| observed losses', introduced.counts.lost);
  }
  console.log(c.repo + '#' + c.pr, '| restored', forward.counts.restored, '| inverse losses', reverse.counts.lost);
}
