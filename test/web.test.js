import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('offline build includes the current analysis core and valid content policy hashes', () => {
  const page = read('docs/lockfile-lanes.html');
  assert.doesNotMatch(page, /@@\w+@@|<script\s+src|<link\s+rel/);
  assert.match(page, /default-src 'none'/);
  for (const tag of ['script', 'style']) {
    const body = page.split('<' + tag + '>')[1].split('</' + tag + '>')[0];
    const hash = createHash('sha256').update(body).digest('base64');
    assert.ok(page.includes(tag + "-src 'sha256-" + hash + "'"));
    if (tag === 'script') {
      assert.doesNotThrow(() => new Script(body));
      assert.ok(body.includes(read('src/lanes.js').replace(/^export /gm, '')));
      assert.ok(body.includes(read('web/app.js')));
    }
  }
});
