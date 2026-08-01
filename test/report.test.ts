import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildRows, formatBytes, renderJson, renderTable } from '../src/report.js';
import type { PackageSize, ScanResult } from '../src/types.js';

describe('formatBytes', () => {
  test('bytes below 1024 render as whole B', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(500), '500 B');
    assert.equal(formatBytes(1023), '1023 B');
  });

  test('KB uses 1 decimal', () => {
    assert.equal(formatBytes(1024), '1.0 KB');
    assert.equal(formatBytes(1536), '1.5 KB');
  });

  test('MB uses 2 decimals', () => {
    assert.equal(formatBytes(1024 * 1024), '1.00 MB');
  });

  test('GB uses 2 decimals', () => {
    assert.equal(formatBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB');
  });
});

const pkgs: PackageSize[] = [
  { name: 'small', bytes: 10 },
  { name: 'big', bytes: 100 },
  { name: 'medium', bytes: 50 },
];

describe('buildRows', () => {
  test('sorts by size descending (default)', () => {
    const rows = buildRows(pkgs, 'size', 15);
    assert.deepEqual(rows.map((r) => r.name), ['big', 'medium', 'small']);
  });

  test('sorts by name', () => {
    const rows = buildRows(pkgs, 'name', 15);
    assert.deepEqual(rows.map((r) => r.name), ['big', 'medium', 'small']);
  });

  test('respects the top limit', () => {
    const rows = buildRows(pkgs, 'size', 2);
    assert.deepEqual(rows.map((r) => r.name), ['big', 'medium']);
  });

  test('formats every row with formatBytes', () => {
    const rows = buildRows(pkgs, 'size', 15);
    assert.deepEqual(rows.map((r) => r.display), ['100 B', '50 B', '10 B']);
  });
});

describe('renderTable', () => {
  const result: ScanResult = { packages: pkgs, totalBytes: 160 };

  test('includes header, Total row and node_modules total size', () => {
    const text = renderTable(result, { top: 15, sort: 'size', color: false });
    assert.ok(text.includes('Package'));
    assert.ok(text.includes('big'));
    assert.ok(text.includes('100 B'));
    assert.ok(text.includes('Total'));
    assert.ok(text.includes('160 B'));
    assert.ok(text.includes('node_modules total size: 160 B'));
  });

  test('Total row sums only the displayed top-N rows', () => {
    const text = renderTable(result, { top: 2, sort: 'size', color: false });
    assert.ok(text.includes('150 B')); // 100 + 50
    assert.ok(text.includes('node_modules total size: 160 B'));
    assert.ok(!text.includes('small'));
  });

  test('no ANSI escapes when color is disabled', () => {
    const text = renderTable(result, { top: 15, sort: 'size', color: false });
    assert.ok(!text.includes(String.fromCharCode(27)));
  });
});

describe('renderJson', () => {
  const result: ScanResult = { packages: pkgs, totalBytes: 160 };

  test('emits parseable JSON with sorted, top-limited packages', () => {
    const text = renderJson(result, { top: 2, sort: 'size', color: false });
    const data = JSON.parse(text) as {
      packages: { name: string; bytes: number }[];
      totalShown: number;
      totalBytes: number;
      top: number;
      sort: string;
    };
    assert.deepEqual(data.packages.map((p) => p.name), ['big', 'medium']);
    assert.equal(data.totalShown, 150);
    assert.equal(data.totalBytes, 160);
    assert.equal(data.top, 2);
    assert.equal(data.sort, 'size');
  });
});
