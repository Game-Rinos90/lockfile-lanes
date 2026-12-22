import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8').replace(/\r\n/g, '\n');
const digest = value => createHash('sha256').update(value).digest('base64');
const data = { base: JSON.parse(read('examples/base.json')), candidate: JSON.parse(read('examples/candidate.json')) };
const css = read('web/style.css');
const js = [
  "(() => { 'use strict';",
  read('src/lanes.js').replace(/^export /gm, ''),
  'const demoFiles = ' + JSON.stringify(data).replaceAll('<', '\\u003c') + ';',
  read('web/app.js'),
  '})();'
].join('\n');

if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw new Error('Unexpected closing tag in bundle.');
const tokens = { CSS: css, JS: js, CSS_HASH: digest(css), JS_HASH: digest(js), VERSION: JSON.parse(read('package.json')).version };
const html = read('web/template.html').replace(/@@([A-Z_]+)@@/g, (_, key) => tokens[key]);
mkdirSync(new URL('docs/', root), { recursive: true });
writeFileSync(new URL('docs/lockfile-lanes.html', root), html);
console.log('Built docs/lockfile-lanes.html (' + Buffer.byteLength(html) + ' bytes).');
