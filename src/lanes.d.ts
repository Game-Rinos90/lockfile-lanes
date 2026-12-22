export type Status = 'lost' | 'new' | 'existing' | 'gap' | 'restored' | 'unknown' | 'ok';
export type Policy = 'loss' | 'gap' | 'never';
export type Resolution = {
  state: 'present' | 'missing' | 'mismatch' | 'unknown';
  location: string | null;
  version: string | null;
  expected: string | null;
};
export type Platform = {
  os: string[];
  cpu: string[];
  libc: string[];
  sources: Partial<Record<'os' | 'cpu' | 'libc', 'candidate' | 'base' | 'name'>>;
};
export type Edge = {
  status: Status;
  parent: string;
  location: string;
  dependency: string;
  platform: Platform;
  before: Resolution | null;
  current: Resolution;
};
export type Report = {
  schemaVersion: 1;
  mode: 'diff' | 'scan';
  targets: string[];
  warnings: string[];
  packages: number;
  ignored: number;
  filtered: number;
  counts: Record<Status, number>;
  rows: Edge[];
};
export const MAX_BYTES: number;
export function parseLock(text: string): unknown;
export function analyze(candidate: unknown, options?: { base?: unknown; targets?: string[] }): Report;
export function platformLabel(platform: Platform): string;
export function exitCode(report: Report, policy?: Policy): 0 | 1;
