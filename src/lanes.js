// Pure analysis shared by Node, the Action and the offline browser tool.
export const MAX_BYTES = 32 * 1024 * 1024;
const MAX_ENTRIES = 150_000;
const MAX_EDGES = 100_000;
const osNames = new Set('aix android darwin freebsd haiku linux netbsd openbsd sunos win32 cygwin openharmony wasi'.split(' '));
const cpuNames = new Set('arm arm64 ia32 loong64 mips mipsel mips64el ppc ppc64 riscv64 s390 s390x x64 wasm32'.split(' '));
const fields = ['os', 'cpu', 'libc'];
const pinPattern = /^v?(\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?)(?:\+[\da-zA-Z.-]+)?$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (map, key) => Object.hasOwn(map, key) ? map[key] : undefined;

export function parseLock(text) {
  if (typeof text !== 'string') throw new TypeError('Expected JSON text.');
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
    throw new Error('Lockfile exceeds 32 MiB.');
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    // SyntaxError messages can contain fragments of a private registry URL.
    throw new Error('Invalid JSON. Check the file for merge conflicts or truncation.');
  }
}

function packagesOf(lock, label) {
  if (!object(lock) || ![2, 3].includes(lock.lockfileVersion) || !object(lock.packages)) {
    throw new Error(label + ' must be an npm v2 or v3 lockfile with a packages object.');
  }
  const packages = lock.packages;
  const keys = Object.keys(packages);
  if (!keys.length || keys.length > MAX_ENTRIES) {
    throw new Error(label + ' must contain 1 to 150,000 package entries.');
  }
  let count = 0;
  for (const key of keys) {
    const pkg = packages[key];
    if (!object(pkg) || key.length > 2048 || key.split('/').length > 128 ||
        (pkg.name !== undefined && (typeof pkg.name !== 'string' || pkg.name.length > 512)) ||
        (pkg.version !== undefined && typeof pkg.version !== 'string')) {
      throw new Error('Invalid or excessively deep package entry in ' + label + '.');
    }
    for (const field of fields) {
      const v = pkg[field];
      if (v !== undefined && !(typeof v === 'string' && v.length <= 64) &&
          !(Array.isArray(v) && v.length <= 64 && v.every(x => typeof x === 'string' && x.length <= 64))) {
        throw new Error('Invalid ' + field + ' constraint in ' + label + '.');
      }
    }
    if (pkg.optionalDependencies === undefined) continue;
    if (!object(pkg.optionalDependencies)) throw new Error('Invalid optionalDependencies in ' + label + '.');
    for (const [name, spec] of Object.entries(pkg.optionalDependencies)) {
      if (++count > MAX_EDGES) throw new Error('More than 100,000 optional dependencies in ' + label + '.');
      if (!name || name.length > 256 || typeof spec !== 'string' || spec.length > 8192) {
        throw new Error('Invalid optional dependency in ' + label + '.');
      }
    }
  }
  return packages;
}

function moduleName(path, entry) {
  if (!path) return '(root)';
  return entry.name || path.split(/(?:^|\/)node_modules\//).pop();
}

// Resolve from the declaring package, including workspace directories. A nearer
// installation shadows the root even when it fails an exact version pin.
function lookup(packages, from, name) {
  let dir = from;
  while (true) {
    if (dir !== 'node_modules' && !dir.endsWith('/node_modules')) {
      const path = (dir ? dir + '/' : '') + 'node_modules/' + name;
      const entry = own(packages, path);
      if (entry) {
        if (!entry.link) return { location: path, entry };
        // npm stores workspace link targets relative to the project root.
        const dest = typeof entry.resolved === 'string' ? entry.resolved.replace(/^\.\//, '') : '';
        const target = dest && own(packages, dest);
        return { location: path, entry: target && !target.link ? target : null };
      }
    }
    if (!dir) return { location: null, entry: null };
    dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/')));
  }
}

function pin(value) {
  return typeof value === 'string' && value.length < 256 ? pinPattern.exec(value)?.[1] ?? null : null;
}

function resolution(hit, spec) {
  const expected = pin(spec);
  const version = pin(hit.entry?.version);
  let state = 'present';
  if (!hit.location) state = 'missing';
  else if (!hit.entry || (expected && !version)) state = 'unknown';
  else if (expected && expected !== version) state = 'mismatch';
  return { state, location: hit.location, version, expected };
}

// A name hint is useful when the very record providing metadata vanished.
// Require both OS and CPU. Never treat a generic optional add-on as a platform.
function hint(name) {
  const tokens = name.toLowerCase().split(/[-_/]/);
  for (let i = 0; i + 1 < tokens.length; i++) {
    const os = tokens[i] === 'linuxmusl' ? 'linux' : tokens[i];
    const cpu = tokens[i + 1];
    if (!osNames.has(os) || !cpuNames.has(cpu)) continue;
    const suffix = tokens[i + 2] || '';
    const libc = os !== 'linux' ? null :
      tokens[i] === 'linuxmusl' || suffix.startsWith('musl') ? 'musl' :
      /^(gnu|glibc)/.test(suffix) ? 'glibc' : null;
    return { os, cpu, libc };
  }
  return null;
}

function platformFor(name, current, previous) {
  const inferred = hint(name);
  const platform = { os: [], cpu: [], libc: [], sources: {} };
  for (const key of fields) {
    for (const [source, entry] of [['candidate', current], ['base', previous]]) {
      const value = entry?.[key];
      if (value?.length) {
        platform[key] = typeof value === 'string' ? [value] : [...value];
        platform.sources[key] = source;
        break;
      }
    }
    if (!platform[key].length && inferred?.[key] &&
        (key === 'os' || allows(platform.os, inferred.os)) &&
        (key !== 'libc' || allows(platform.cpu, inferred.cpu))) {
      platform[key] = [inferred[key]];
      platform.sources[key] = 'name';
    }
  }
  return fields.some(key => platform[key].length) ? platform : null;
}

function allows(list, value) {
  if (!value || !list.length) return true;
  if (list.includes('!' + value)) return false;
  return list.includes(value) || list.includes('any') || list.every(x => x.startsWith('!'));
}

function parseTarget(value) {
  if (typeof value !== 'string') throw new Error('Expected an os[-cpu[-libc]] target.');
  const parts = value.toLowerCase().split('-');
  const [os, cpu, libc] = parts;
  if (!osNames.has(os) || parts.length > 3 || (parts.length >= 2 && !cpuNames.has(cpu)) ||
      (parts.length === 3 && (os !== 'linux' || !['glibc', 'gnu', 'musl'].includes(libc)))) {
    throw new Error('Invalid target. Try linux-x64-musl, win32-x64 or darwin.');
  }
  return { os, cpu, libc: libc === 'gnu' ? 'glibc' : libc };
}

export function platformLabel(platform) {
  const labels = fields.map(field => platform[field].join('|') || '*');
  return labels.slice(0, platform.libc.length ? 3 : 2).join('-');
}

const broken = result => result?.state === 'missing' || result?.state === 'mismatch';

function classify(current, before, diff) {
  if (current.state === 'unknown') return 'unknown';
  if (!diff) return broken(current) ? 'gap' : 'ok';
  if (broken(current)) {
    if (before?.state === 'present') return 'lost';
    if (broken(before)) return 'existing';
    return before ? 'unknown' : 'new';
  }
  return broken(before) ? 'restored' : 'ok';
}

export function analyze(candidate, { base, targets = [] } = {}) {
  const packages = packagesOf(candidate, 'Candidate');
  const previous = base === undefined ? null : packagesOf(base, 'Base');
  const project = packages['']?.name || candidate.name;
  const priorProject = previous && (previous['']?.name || base.name);
  const warnings = project && priorProject && project !== priorProject
    ? ['The project names differ. Check that both lockfiles belong to the same project.'] : [];
  if (!Array.isArray(targets) || targets.length > 64) throw new Error('Expected up to 64 targets.');
  const filters = targets.map(parseTarget);
  const counts = { lost: 0, new: 0, existing: 0, restored: 0, gap: 0, unknown: 0, ok: 0 };
  const rows = [];
  let ignored = 0, filtered = 0;
  for (const location of Object.keys(packages).sort()) {
    const parent = packages[location];
    if (parent.link || !parent.optionalDependencies) continue;
    const name = moduleName(location, parent);
    const old = previous && own(previous, location);
    const comparable = old && !old.link && moduleName(location, old) === name;
    for (const dependency of Object.keys(parent.optionalDependencies).sort()) {
      const spec = parent.optionalDependencies[dependency];
      const oldSpec = comparable && old.optionalDependencies ? own(old.optionalDependencies, dependency) : undefined;
      const hit = lookup(packages, location, dependency);
      const prior = oldSpec === undefined ? null : lookup(previous, location, dependency);
      const platform = platformFor(dependency, hit.entry, prior?.entry);
      if (!platform) { ignored++; continue; }
      if (filters.length && !filters.some(t => fields.every(k => allows(platform[k], t[k])))) {
        filtered++;
        continue;
      }
      const current = resolution(hit, spec);
      const before = prior ? resolution(prior, oldSpec) : null;
      const status = classify(current, before, !!previous);
      counts[status]++;
      rows.push({ status, parent: name, location, dependency, platform, before, current });
    }
  }
  return { schemaVersion: 1, mode: previous ? 'diff' : 'scan', targets: [...targets], warnings,
    packages: Object.keys(packages).length, ignored, filtered, counts, rows };
}

export function exitCode(report, policy = report.mode === 'diff' ? 'loss' : 'gap') {
  if (policy === 'never') return 0;
  if (policy === 'loss' && report.mode === 'diff') return Number(report.counts.lost > 0);
  if (policy === 'gap') return Number(report.rows.some(row => broken(row.current)));
  throw new Error('Use fail-on gap, never, or loss (requires a base).');
}
