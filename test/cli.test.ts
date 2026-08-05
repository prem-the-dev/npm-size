import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { main, parseArgs, parseSize, resolveNodeModules } from '../src/cli.js';
import { scanNodeModules } from '../src/scan.js';
import type { ScanResult } from '../src/types.js';

const dirs: string[] = [];

class Capture extends Writable {
  chunks: string[] = [];
  _write(chunk: string | Buffer, _enc: BufferEncoding, cb: (error?: Error | null) => void): void {
    this.chunks.push(chunk.toString());
    cb();
  }
  get text(): string {
    return this.chunks.join('');
  }
}

function makeFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'npm-size-cli-'));
  dirs.push(dir);
  return dir;
}

function write(dir: string, rel: string, size: number): void {
  const full = join(dir, rel);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, Buffer.alloc(size, 0x61));
}

/** pkg-a (100B + nested dep 50B), @scope/b (30B), .bin/x (10B, skipped). */
function buildDemoTree(dir: string): string {
  const nm = join(dir, 'node_modules');
  mkdirSync(nm, { recursive: true });
  write(nm, 'pkg-a/index.js', 100);
  write(nm, 'pkg-a/node_modules/dep/dep.js', 50);
  write(nm, '@scope/b/b.js', 30);
  write(nm, '.bin/x', 10);
  return nm;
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

function run(argv: string[], cwd: string): { code: number; stdout: string; stderr: string } {
  const out = new Capture();
  const err = new Capture();
  const code = main(argv, { stdout: out, stderr: err, cwd });
  return { code, stdout: out.text, stderr: err.text };
}

describe('parseArgs', () => {
  test('defaults', () => {
    const r = parseArgs([]);
    assert.equal(r.kind, 'run');
    if (r.kind === 'run') {
      assert.equal(r.pathArg, null);
      assert.equal(r.top, 15);
      assert.equal(r.sort, 'size');
      assert.equal(r.json, false);
      assert.equal(r.noColor, false);
      assert.equal(r.noScoped, false);
      assert.equal(r.noHidden, false);
    }
  });

  test('parses flags and a positional path in any order', () => {
    const r = parseArgs([
      'C:/proj',
      '--top',
      '5',
      '--sort',
      'name',
      '--json',
      '--no-color',
      '--no-scoped',
      '--no-hidden',
    ]);
    assert.equal(r.kind, 'run');
    if (r.kind === 'run') {
      assert.equal(r.pathArg, 'C:/proj');
      assert.equal(r.top, 5);
      assert.equal(r.sort, 'name');
      assert.equal(r.json, true);
      assert.equal(r.noColor, true);
      assert.equal(r.noScoped, true);
      assert.equal(r.noHidden, true);
    }
  });

  test('supports --flag=value forms', () => {
    const r = parseArgs(['--top=3', '--sort=name']);
    assert.equal(r.kind, 'run');
    if (r.kind === 'run') {
      assert.equal(r.top, 3);
      assert.equal(r.sort, 'name');
    }
  });

  test('help and version short-circuit', () => {
    assert.equal(parseArgs(['--help']).kind, 'help');
    assert.equal(parseArgs(['-h']).kind, 'help');
    assert.equal(parseArgs(['--version']).kind, 'version');
    assert.equal(parseArgs(['-v']).kind, 'version');
  });

  test('rejects bad input', () => {
    assert.equal(parseArgs(['--bogus']).kind, 'error');
    assert.equal(parseArgs(['--top', 'abc']).kind, 'error');
    assert.equal(parseArgs(['--top', '0']).kind, 'error');
    assert.equal(parseArgs(['--sort', 'weird']).kind, 'error');
    assert.equal(parseArgs(['a', 'b']).kind, 'error');
  });

  test('parseSize parses human sizes', () => {
    assert.equal(parseSize('1024'), 1024);
    assert.equal(parseSize('1k'), 1000);
    assert.equal(parseSize('500k'), 500000);
    assert.equal(parseSize('2m'), 2000000);
    assert.equal(parseSize('1g'), 1000000000);
    assert.equal(parseSize(' 3K '), 3000);
    assert.equal(parseSize('abc'), null);
    assert.equal(parseSize('10x'), null);
    assert.equal(parseSize(''), null);
  });
});

describe('resolveNodeModules', () => {
  test('resolves a project dir containing node_modules', () => {
    const dir = makeFixture();
    buildDemoTree(dir);
    assert.equal(resolveNodeModules(dir, process.cwd()), join(dir, 'node_modules'));
  });

  test('accepts a node_modules dir directly', () => {
    const dir = makeFixture();
    const nm = buildDemoTree(dir);
    assert.equal(resolveNodeModules(nm, process.cwd()), nm);
  });

  test('returns null when node_modules is missing', () => {
    const dir = makeFixture();
    assert.equal(resolveNodeModules(dir, process.cwd()), null);
    assert.equal(resolveNodeModules(join(dir, 'nope'), process.cwd()), null);
  });
});

describe('CLI integration (real fixture tree)', () => {
  test('scan attributes bytes: pkg-a=150, @scope/b=30, total=180', () => {
    const dir = makeFixture();
    const nm = buildDemoTree(dir);
    const result: ScanResult = scanNodeModules(nm);
    const byName = new Map(result.packages.map((p) => [p.name, p.bytes]));
    assert.equal(byName.get('pkg-a'), 150);
    assert.equal(byName.get('@scope/b'), 30);
    assert.ok(!byName.has('.bin'));
    assert.equal(result.totalBytes, 180);
  });

  test('main prints the table and exits 0', () => {
    const dir = makeFixture();
    buildDemoTree(dir);
    const { code, stdout, stderr } = run([], dir);
    assert.equal(code, 0);
    assert.equal(stderr, '');
    assert.ok(stdout.includes('pkg-a'));
    assert.ok(stdout.includes('150 B'));
    assert.ok(stdout.includes('@scope/b'));
    assert.ok(stdout.includes('30 B'));
    assert.ok(stdout.includes('Total'));
    assert.ok(stdout.includes('180 B'));
    assert.ok(stdout.includes('node_modules total size: 180 B'));
    assert.ok(!stdout.includes('10 B')); // .bin bytes never reported
  });

  test('main --json emits machine-readable output', () => {
    const dir = makeFixture();
    buildDemoTree(dir);
    const { code, stdout } = run(['--json'], dir);
    assert.equal(code, 0);
    const data = JSON.parse(stdout) as {
      packages: { name: string; bytes: number }[];
      totalBytes: number;
      totalShown: number;
    };
    const byName = new Map(data.packages.map((p) => [p.name, p.bytes]));
    assert.equal(byName.get('pkg-a'), 150);
    assert.equal(byName.get('@scope/b'), 30);
    assert.equal(data.totalBytes, 180);
    assert.equal(data.totalShown, 180);
  });

  test('--no-scoped excludes @-prefixed packages', () => {
    const dir = makeFixture();
    buildDemoTree(dir);
    const { code, stdout } = run(['--no-scoped'], dir);
    assert.equal(code, 0);
    assert.ok(stdout.includes('pkg-a'));
    assert.ok(!stdout.includes('@scope/b'));
    assert.ok(stdout.includes('node_modules total size: 150 B'));
  });

  test('--no-hidden excludes nested hidden dirs', () => {
    const dir = makeFixture();
    const nm = buildDemoTree(dir);
    write(nm, 'pkg-a/.cache/cache.bin', 20);
    const def = run([], dir);
    assert.ok(def.stdout.includes('170 B'));
    const noHidden = run(['--no-hidden'], dir);
    assert.ok(noHidden.stdout.includes('150 B'));
    assert.ok(noHidden.stdout.includes('node_modules total size: 180 B'));
  });

  test('--top limits the table and --sort name orders alphabetically', () => {
    const dir = makeFixture();
    buildDemoTree(dir);
    const top1 = run(['--top', '1'], dir);
    assert.ok(top1.stdout.includes('pkg-a'));
    assert.ok(!top1.stdout.includes('@scope/b'));
    const byName = run(['--sort', 'name'], dir);
    const idxScope = byName.stdout.indexOf('@scope/b');
    const idxPkgA = byName.stdout.indexOf('pkg-a');
    assert.ok(idxScope > -1 && idxPkgA > -1 && idxScope < idxPkgA);
  });

  test('--min hides packages below the threshold', () => {
    const dir = makeFixture();
    buildDemoTree(dir);
    const { code, stdout } = run(['--min', '40'], dir);
    assert.equal(code, 0);
    assert.ok(stdout.includes('pkg-a')); // 150 B
    assert.ok(!stdout.includes('@scope/b')); // 30 B < 40
    assert.ok(!stdout.includes('180 B')); // total recalculated
    assert.ok(stdout.includes('150 B')); // pkg-a alone
  });

  test('--min accepts k/m suffixes', () => {
    const dir = makeFixture();
    buildDemoTree(dir);
    const { code, stdout } = run(['--min', '1k'], dir);
    assert.equal(code, 0);
    // nothing in the demo tree is >= 1 KB, so pkg-a/others are hidden
    assert.ok(!stdout.includes('pkg-a'));
  });

  test('exit 1 with a helpful message when node_modules is missing', () => {
    const dir = makeFixture();
    const { code, stdout, stderr } = run(['.'], dir);
    assert.equal(code, 1);
    assert.equal(stdout, '');
    assert.ok(stderr.includes('node_modules not found'));
  });

  test('accepts an explicit path to a project dir and to node_modules', () => {
    const dir = makeFixture();
    buildDemoTree(dir);
    const viaProject = run([dir], process.cwd());
    assert.equal(viaProject.code, 0);
    assert.ok(viaProject.stdout.includes('150 B'));
    const viaNm = run([join(dir, 'node_modules')], process.cwd());
    assert.equal(viaNm.code, 0);
    assert.ok(viaNm.stdout.includes('150 B'));
  });

  test('--help and --version exit 0', () => {
    const out = new Capture();
    const err = new Capture();
    assert.equal(main(['--help'], { stdout: out, stderr: err, cwd: process.cwd() }), 0);
    assert.ok(out.text.includes('Usage:'));
    assert.equal(main(['--version'], { stdout: out, stderr: err, cwd: process.cwd() }), 0);
    assert.ok(out.text.includes('npm-size v1.0.0'));
  });
});
