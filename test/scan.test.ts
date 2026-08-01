import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanNodeModules } from '../src/scan.js';
import type { ScanResult } from '../src/types.js';

const dirs: string[] = [];

function makeFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'npm-size-scan-'));
  dirs.push(dir);
  return dir;
}

function write(dir: string, rel: string, size: number): void {
  const full = join(dir, rel);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, Buffer.alloc(size, 0x61));
}

after(() => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function bytesOf(result: ScanResult, name: string): number | undefined {
  return result.packages.find((p) => p.name === name)?.bytes;
}

describe('scanNodeModules', () => {
  test('attributes nested node_modules bytes to the top-level package', () => {
    const dir = makeFixture();
    const nm = join(dir, 'node_modules');
    mkdirSync(nm, { recursive: true });
    write(nm, 'pkg-a/index.js', 100);
    write(nm, 'pkg-a/node_modules/dep/dep.js', 50);
    const result = scanNodeModules(nm);
    assert.equal(bytesOf(result, 'pkg-a'), 150);
    assert.equal(bytesOf(result, 'dep'), undefined);
    assert.equal(result.totalBytes, 150);
  });

  test('attributes scoped @scope/pkg as a single top-level package', () => {
    const dir = makeFixture();
    const nm = join(dir, 'node_modules');
    mkdirSync(nm, { recursive: true });
    write(nm, '@scope/b/b.js', 30);
    write(nm, '@scope/b/node_modules/inner/x.js', 7);
    const result = scanNodeModules(nm);
    assert.equal(bytesOf(result, '@scope/b'), 37);
    assert.equal(bytesOf(result, 'inner'), undefined);
    assert.equal(result.totalBytes, 37);
  });

  test('skips .bin and hidden top-level entries', () => {
    const dir = makeFixture();
    const nm = join(dir, 'node_modules');
    mkdirSync(nm, { recursive: true });
    write(nm, 'pkg-a/index.js', 100);
    write(nm, '.bin/x', 10);
    write(nm, '.cache/stuff.bin', 10);
    write(nm, '.package-lock.json', 10);
    const result = scanNodeModules(nm);
    assert.equal(bytesOf(result, 'pkg-a'), 100);
    assert.equal(result.packages.length, 1);
    assert.equal(result.totalBytes, 100);
  });

  test('counts nested hidden dirs by default and excludes them with skipHidden', () => {
    const dir = makeFixture();
    const nm = join(dir, 'node_modules');
    mkdirSync(nm, { recursive: true });
    write(nm, 'pkg-a/index.js', 100);
    write(nm, 'pkg-a/.cache/cache.bin', 20);
    const withHidden = scanNodeModules(nm);
    assert.equal(bytesOf(withHidden, 'pkg-a'), 120);
    assert.equal(withHidden.totalBytes, 120);
    const without = scanNodeModules(nm, { skipHidden: true });
    assert.equal(bytesOf(without, 'pkg-a'), 100);
    assert.equal(without.totalBytes, 100);
  });

  test('does not follow directory symlinks', (t) => {
    const dir = makeFixture();
    const nm = join(dir, 'node_modules');
    mkdirSync(nm, { recursive: true });
    write(nm, 'pkg-a/index.js', 100);
    let linkCreated = false;
    try {
      symlinkSync(join(nm, 'pkg-a'), join(nm, 'pkg-b'), 'junction');
      linkCreated = true;
    } catch {
      linkCreated = false;
    }
    if (!linkCreated) {
      t.skip('cannot create symlinks in this environment');
      return;
    }
    const result = scanNodeModules(nm);
    assert.equal(bytesOf(result, 'pkg-a'), 100);
    assert.equal(bytesOf(result, 'pkg-b'), undefined);
    assert.equal(result.totalBytes, 100);
  });

  test('stray files directly in node_modules are attributed to their own name', () => {
    const dir = makeFixture();
    const nm = join(dir, 'node_modules');
    mkdirSync(nm, { recursive: true });
    write(nm, 'pkg-a/index.js', 100);
    write(nm, 'loose-file', 13);
    const result = scanNodeModules(nm);
    assert.equal(bytesOf(result, 'loose-file'), 13);
    assert.equal(result.totalBytes, 113);
  });
});
