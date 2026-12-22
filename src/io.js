import { openSync, fstatSync, readFileSync, closeSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { relative, resolve, isAbsolute, sep, dirname, basename } from 'node:path';
import { MAX_BYTES, parseLock } from './lanes.js';

function decode(data) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); }
  catch { throw new Error('Expected a UTF-8 lockfile.'); }
  return parseLock(text);
}

export function readLock(file) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error('Expected a regular file up to 32 MiB.');
    return decode(readFileSync(fd));
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function git(args, hint, maxBuffer = 4096) {
  const result = spawnSync('git', args, {
    windowsHide: true, maxBuffer, env: { ...process.env, GIT_NO_LAZY_FETCH: '1',
      GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' }
  });
  if (result.error?.code === 'ENOENT') throw new Error('Git is required for revision comparison.');
  if (result.error?.code === 'ENOBUFS') throw new Error('Git output exceeds the size limit.');
  if (result.status !== 0 || result.error) throw new Error(hint);
  return result.stdout;
}

function repoPath(file) {
  // Git expands Windows 8.3 paths while process.cwd() can keep short names.
  // Get the root and the current directory prefix from the same source.
  const [top, prefix] = git(['rev-parse', '--show-toplevel', '--show-prefix'],
    'Run inside a Git working tree.', 16384).toString().split(/\r?\n/);
  let absolute = resolve(top, prefix, file);
  if (isAbsolute(file)) {
    try { absolute = resolve(realpathSync.native(dirname(file)), basename(file)); }
    catch (error) {
      // Paths from a historical revision need not exist in the working tree.
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const path = relative(top, absolute).split(sep).join('/');
  if (!path || isAbsolute(path) || path === '..' || path.startsWith('../') || /[:\r\n\0]/.test(path)) {
    throw new Error('Lockfile must be inside the repository.');
  }
  return { path, top };
}

function readBlob(sha, path) {
  const id = sha + ':' + path;
  const message = 'Lockfile unavailable at this revision. Check the path and Git history.';
  const size = Number(git(['cat-file', '-s', id], message).toString());
  if (!Number.isSafeInteger(size) || size > MAX_BYTES) throw new Error('Git blob exceeds 32 MiB.');
  return decode(git(['cat-file', 'blob', id], message, MAX_BYTES));
}

export function readRevision(ref, file) {
  if (!ref || ref.startsWith('-') || /[\s:\0]/.test(ref)) throw new Error('Invalid Git revision.');
  const { path } = repoPath(file);
  const sha = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'],
    'Git revision unavailable. Check your ref and fetch depth.').toString().trim();
  return readBlob(sha, path);
}

// Keep only two decoded snapshots in memory. Stop at creation or deletion
// boundaries rather than comparing independent files at the same path.
export function* snapshots(file, depth) {
  if (!Number.isInteger(depth) || depth < 1 || depth > 100) {
    throw new Error('History depth must be an integer from 1 to 100.');
  }
  const { path, top } = repoPath(file);
  const history = git(['-C', top, 'log', '--first-parent', '--no-renames', '--no-color', '--no-show-signature',
    '--format=%H', '-n', String(depth + 1), 'HEAD', '--', path],
    'Could not read local Git history.', 8192).toString().trim().split(/\r?\n/).filter(Boolean);
  if (!history.length) throw new Error('No local Git history found for this path.');
  for (const sha of history) {
    const exists = git(['-C', top, 'ls-tree', '-z', sha, '--', path],
      'Could not inspect Git tree.').length;
    if (!exists) break;
    yield { sha, lock: readBlob(sha, path) };
  }
}
