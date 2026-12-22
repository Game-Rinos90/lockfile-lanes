const get = id => document.getElementById(id);
const labels = { lost: 'Lost', existing: 'Existing', new: 'New', gap: 'Gap',
  unknown: 'Unknown', restored: 'Restored', ok: 'Present' };
const kinds = ['base', 'candidate'];
const pageSize = 50;
let files = {}, sample = false, report, selected = 'all', limit = pageSize, generation = 0;
const pending = { base: 0, candidate: 0 };

function node(tag, value = '', className = '') {
  const el = document.createElement(tag);
  el.textContent = value;
  if (className) el.className = className;
  return el;
}

function sourceDetail(platform) {
  return Object.entries(platform.sources).map(([field, source]) =>
    field + ' from ' + (source === 'name' ? 'name hint' : source)).join(' · ');
}

function describe(r) {
  if (!r) return 'No comparable declaration';
  const location = r.location || 'No resolved path';
  return location + ' · ' + r.state + (r.version ? ' ' + r.version : '') +
    (r.expected ? ' · pinned to ' + r.expected : ' · no exact pin checked');
}

function rowView(row) {
  const detail = node('details');
  const top = node('summary', '', 'grid');
  top.append(node('span', labels[row.status], 'badge ' + row.status),
    node('span', row.dependency, 'pkg'), node('span', platformLabel(row.platform), 'target'),
    node('span', row.parent, 'parent'), node('span', '›', 'caret'));
  const info = node('div', '', 'info');
  const dl = node('dl');
  function add(label, text) { dl.append(node('dt', label), node('dd', text)); }
  add('Parent path', row.location || '(root)');
  if (report.mode === 'diff') add('Base', describe(row.before));
  add('Candidate', describe(row.current));
  add('Platform', sourceDetail(row.platform));
  info.append(dl);
  detail.append(top, info);
  return detail;
}

function drawRows() {
  if (!report) return;
  const needle = get('query').value.toLowerCase().trim();
  const platform = get('target').value;
  const filtered = report.rows.filter(row =>
    (selected === 'all' || row.status === selected) &&
    (!platform || platform === platformLabel(row.platform)) &&
    (!needle || (row.dependency + ' ' + row.parent + ' ' + row.location).toLowerCase().includes(needle)));
  const visible = filtered.slice(0, limit);
  get('rows').replaceChildren(...visible.map(rowView));
  if (!visible.length) {
    get('rows').append(node('p', report.rows.length ? 'No matching packages. Try another filter.' :
      'No platform-specific optional dependencies detected in this file.', 'notice'));
  }
  get('count').textContent = 'Showing ' + visible.length + ' of ' + filtered.length + ' matching dependencies';
  get('more').hidden = limit >= filtered.length;
}

function drawTabs() {
  get('tabs').replaceChildren();
  for (const [status, title] of Object.entries({ all: 'All', ...labels })) {
    const n = status === 'all' ? report.rows.length : report.counts[status];
    if (!n && status !== 'all') continue;
    const b = node('button', title);
    b.append(node('small', String(n)));
    b.setAttribute('aria-pressed', String(status === selected));
    b.addEventListener('click', () => {
      selected = status;
      for (const tab of get('tabs').children) tab.setAttribute('aria-pressed', String(tab === b));
      limit = pageSize;
      drawRows();
    });
    get('tabs').append(b);
  }
}

function update() {
  get('error').hidden = true;
  for (const kind of kinds) {
    const file = files[kind];
    const hint = kind === 'base' ? 'Drop a previous lockfile or browse' : 'Drop a lockfile or browse';
    get(kind + 'Label').textContent = file?.name || hint;
    get(kind + 'Size').textContent = file ? file.size : '';
  }
  get('switch').disabled = !files.base && !files.candidate;
  get('demo').hidden = sample;
  get('context').textContent = sample ? 'Example data · Choose a file to start your own review.' :
    'Drop a file or select a box to browse. Your files stay in this tab.';
  get('empty').hidden = !!files.candidate;
  get('results').hidden = !files.candidate;
  report = null;
  if (!files.candidate) return;
  report = analyze(files.candidate.data, { base: files.base?.data });
  const order = Object.keys(labels);
  report.rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const targets = [...new Set(report.rows.map(r => platformLabel(r.platform)))].sort();
  const all = new Option('All platforms', '');
  get('target').replaceChildren(all, ...targets.map(t => new Option(t, t)));
  const n = report.counts;
  const verdict = report.mode === 'diff' ?
    n.lost + ' lost · ' + n.existing + ' existing · ' + n.restored + ' restored' :
    n.gap + (n.gap === 1 ? ' gap · ' : ' gaps · ') + n.ok + ' present';
  get('subtitle').textContent = report.rows.length ? verdict + ' · ' + report.packages + ' package entries' : 'No matching declarations';
  if (report.warnings.length) {
    get('error').textContent = report.warnings.join(' ');
    get('error').hidden = false;
  }
  get('query').value = '';
  selected = 'all';
  limit = pageSize;
  drawTabs();
  drawRows();
}

function reset(withDemo) {
  generation++;
  sample = withDemo;
  files = {};
  if (sample) {
    for (const kind of kinds) files[kind] = { name: kind + '.json', data: demoFiles[kind], size: 'Example' };
  }
  update();
}

async function selectFile(kind, file) {
  if (!file) return;
  if (sample) reset(false);
  const id = ++pending[kind], cycle = generation;
  delete files[kind];
  update();
  try {
    if (file.size > MAX_BYTES) throw new Error('Lockfile exceeds 32 MiB.');
    const bytes = await file.arrayBuffer();
    if (cycle !== generation || id !== pending[kind]) return;
    const data = parseLock(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    packagesOf(data, kind === 'base' ? 'Base' : 'Candidate');
    files[kind] = { name: file.name, size: Math.max(1, Math.round(file.size / 1024)) + ' KiB', data };
    update();
  } catch (error) {
    if (cycle !== generation || id !== pending[kind]) return;
    get('error').textContent = 'Could not open ' + kind + '. ' + error.message;
    get('error').hidden = false;
  }
}

for (const kind of kinds) {
  const input = get(kind + 'File');
  input.addEventListener('change', () => {
    selectFile(kind, input.files[0]);
    input.value = '';
  });
  const box = get(kind + 'Box');
  box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('over'); });
  box.addEventListener('dragleave', () => box.classList.remove('over'));
  box.addEventListener('drop', e => {
    e.preventDefault();
    box.classList.remove('over');
    selectFile(kind, e.dataTransfer.files[0]);
  });
}
get('reset').onclick = () => reset(false);
get('demo').onclick = () => reset(true);
get('switch').onclick = () => {
  generation++;
  [files.base, files.candidate] = [files.candidate, files.base];
  update();
};
get('query').oninput = get('target').onchange = () => { limit = pageSize; drawRows(); };
get('more').onclick = () => { limit += pageSize; drawRows(); };
get('guide').onclick = () => get('manual').showModal();
get('close').onclick = () => get('manual').close();
get('save').onclick = () => {
  const blob = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' });
  const link = node('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'lockfile-lanes.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};
reset(true);
