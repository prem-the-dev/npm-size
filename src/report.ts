import type { PackageSize, ScanResult } from './types.js';

export type SortKey = 'size' | 'name';

const UNITS = ['B', 'KB', 'MB', 'GB'];

/** Human-readable byte count: B (<1024), KB (1 decimal), MB/GB (2 decimals). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) bytes = 0;
  if (bytes < 1024) return `${bytes} B`;
  let value = bytes;
  let unit = 0;
  do {
    value /= 1024;
    unit++;
  } while (value >= 1024 && unit < UNITS.length - 1);
  const decimals = unit === 1 ? 1 : 2;
  return `${value.toFixed(decimals)} ${UNITS[unit]}`;
}

export interface Row {
  name: string;
  bytes: number;
  display: string;
}

/** Sort packages and slice to the top N, adding a pre-formatted size. */
export function buildRows(packages: PackageSize[], sort: SortKey, top: number): Row[] {
  const sorted = [...packages].sort((a, b) => {
    if (sort === 'name') return a.name.localeCompare(b.name);
    return b.bytes - a.bytes || a.name.localeCompare(b.name);
  });
  return sorted.slice(0, top).map((p) => ({ name: p.name, bytes: p.bytes, display: formatBytes(p.bytes) }));
}

export interface RenderOptions {
  top: number;
  sort: SortKey;
  color: boolean;
}

/** Render the top-N table with a Total row and the node_modules total size. */
export function renderTable(result: ScanResult, opts: RenderOptions): string {
  const rows = buildRows(result.packages, opts.sort, opts.top);
  const esc = String.fromCharCode(27);
  const bold = opts.color ? esc + '[1m' : '';
  const reset = opts.color ? esc + '[0m' : '';

  const nameWidth = Math.max(7, 'Total'.length, ...rows.map((r) => r.name.length));
  const sizeWidth = Math.max(4, ...rows.map((r) => r.display.length));
  const totalShown = rows.reduce((sum, r) => sum + r.bytes, 0);

  const lines: string[] = [];
  lines.push(bold + 'Package'.padEnd(nameWidth) + '  ' + 'Size'.padStart(sizeWidth) + reset);
  lines.push('─'.repeat(nameWidth + 2 + sizeWidth));
  for (const row of rows) {
    lines.push(row.name.padEnd(nameWidth) + '  ' + row.display.padStart(sizeWidth));
  }
  lines.push(bold + 'Total'.padEnd(nameWidth) + '  ' + formatBytes(totalShown).padStart(sizeWidth) + reset);
  lines.push('');
  lines.push(`node_modules total size: ${formatBytes(result.totalBytes)}`);
  return lines.join('\n') + '\n';
}

/** Render the same report as JSON. */
export function renderJson(result: ScanResult, opts: RenderOptions): string {
  const rows = buildRows(result.packages, opts.sort, opts.top);
  const totalShown = rows.reduce((sum, r) => sum + r.bytes, 0);
  const payload = {
    packages: rows.map((r) => ({ name: r.name, bytes: r.bytes })),
    totalShown,
    totalBytes: result.totalBytes,
    top: opts.top,
    sort: opts.sort,
  };
  return JSON.stringify(payload, null, 2) + '\n';
}
