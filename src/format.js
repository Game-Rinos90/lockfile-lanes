import { platformLabel } from './lanes.js';

const statuses = ['lost', 'new', 'existing', 'gap', 'unknown', 'restored', 'ok'];
const clean = value => String(value).replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '?');
const cell = value => clean(value).replace(/[^\w@./+!*| -]/g, '?').replaceAll('|', '\\|').slice(0, 240);

export function summary(report) {
  const values = statuses.filter(key => report.counts[key]).map(key => report.counts[key] + ' ' + key);
  const noun = report.rows.length === 1 ? ' platform edge' : ' platform edges';
  return report.rows.length + noun + (values.length ? '  ·  ' + values.join('  ·  ') : '');
}

function issue(row) {
  const { current } = row;
  if (current.state === 'mismatch') return 'expected ' + current.expected + ', found ' + current.version;
  if (row.status === 'restored') return 'present again';
  return current.state;
}

export function format(report, style = 'text', limit = 50) {
  if (style === 'json') return JSON.stringify(report, null, 2);
  if (!['text', 'markdown'].includes(style)) throw new Error('Use format text, markdown or json.');
  const md = style === 'markdown';
  const lines = [(md ? '## ' : '') + 'Lockfile Lanes / ' + report.mode, '', summary(report)];
  for (const warning of report.warnings) lines.push('', 'Warning: ' + warning);
  const rows = report.rows.filter(row => row.status !== 'ok')
    .sort((a, b) => statuses.indexOf(a.status) - statuses.indexOf(b.status));
  if (rows.length) {
    lines.push('');
    if (md) lines.push('| Change | Platform | Declared by | Optional package | Detail |',
      '| --- | --- | --- | --- | --- |');
    for (const row of rows.slice(0, limit)) {
      const label = platformLabel(row.platform);
      const parent = row.location || '(root)';
      const parts = [row.status.toUpperCase(), label, parent, row.dependency, issue(row)];
      lines.push(md ? '| ' + parts.map(cell).join(' | ') + ' |' : '  ' + parts.map(clean).join('  '));
    }
    if (rows.length > limit) lines.push('', (rows.length - limit) + ' more rows. Use JSON for the full report.');
  }
  if (report.filtered || report.ignored) {
    lines.push('', report.filtered + ' outside target filters. ' + report.ignored + ' without platform evidence.');
  }
  if (!report.rows.length) lines.push('', 'No matching platform dependencies to assess.');
  if (report.rows.some(row => ['missing', 'mismatch'].includes(row.current.state))) {
    lines.push('', 'Review the affected pins. In a clean checkout, run npm install --package-lock-only --ignore-scripts,',
      'inspect the diff, then validate with npm ci on the affected runners.');
  }
  return lines.join('\n');
}
