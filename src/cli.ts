#!/usr/bin/env node
import { existsSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import type { Writable } from 'node:stream';
import { scanNodeModules } from './scan.js';
import type { ScanResult } from './types.js';
import { renderJson, renderTable, type SortKey } from './report.js';

const require = createRequire(import.meta.url);
let VERSION = '1.0.0';
try {
  const pkg = require('../../package.json') as { version?: string };
  if (pkg.version) VERSION = pkg.version;
} catch {
  // keep default
}

export type ParsedArgs =
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'error'; message: string }
  | {
      kind: 'run';
      pathArg: string | null;
      top: number;
      sort: SortKey;
      json: boolean;
      noColor: boolean;
      noScoped: boolean;
      noHidden: boolean;
    };

/** Pure argument parser — returns a discriminated union, never exits. */
export function parseArgs(argv: string[]): ParsedArgs {
  let pathArg: string | null = null;
  let top = 15;
  let sort: SortKey = 'size';
  let json = false;
  let noColor = false;
  let noScoped = false;
  let noHidden = false;
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') return { kind: 'help' };
    if (arg === '-v' || arg === '--version') return { kind: 'version' };
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--no-color') {
      noColor = true;
      continue;
    }
    if (arg === '--no-scoped') {
      noScoped = true;
      continue;
    }
    if (arg === '--no-hidden') {
      noHidden = true;
      continue;
    }
    if (arg === '--top') {
      const value = argv[++i];
      if (value === undefined) return { kind: 'error', message: '--top requires a positive integer' };
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) return { kind: 'error', message: `--top must be a positive integer, got "${value}"` };
      top = n;
      continue;
    }
    if (arg.startsWith('--top=')) {
      const n = Number(arg.slice('--top='.length));
      if (!Number.isInteger(n) || n < 1) return { kind: 'error', message: `--top must be a positive integer, got "${arg.slice('--top='.length)}"` };
      top = n;
      continue;
    }
    if (arg === '--sort') {
      const value = argv[++i];
      if (value === undefined) return { kind: 'error', message: '--sort requires "size" or "name"' };
      if (value !== 'size' && value !== 'name') return { kind: 'error', message: `--sort must be "size" or "name", got "${value}"` };
      sort = value;
      continue;
    }
    if (arg.startsWith('--sort=')) {
      const value = arg.slice('--sort='.length);
      if (value !== 'size' && value !== 'name') return { kind: 'error', message: `--sort must be "size" or "name", got "${value}"` };
      sort = value;
      continue;
    }
    if (arg.startsWith('-') && arg !== '-') return { kind: 'error', message: `Unknown option: ${arg}` };
    positional.push(arg);
  }

  if (positional.length > 1) return { kind: 'error', message: `Unexpected extra argument: "${positional[1]}"` };
  if (positional.length === 1) pathArg = positional[0];
  return { kind: 'run', pathArg, top, sort, json, noColor, noScoped, noHidden };
}

/**
 * Resolve a CLI path argument to a node_modules directory:
 * - a project directory containing node_modules -> that node_modules
 * - a node_modules directory itself -> as-is
 * - anything else -> null
 */
export function resolveNodeModules(input: string, cwd: string): string | null {
  const abs = resolve(cwd, input);
  let st;
  try {
    st = statSync(abs);
  } catch {
    return null;
  }
  if (!st.isDirectory()) return null;
  if (basename(abs) === 'node_modules') return abs;
  const nested = join(abs, 'node_modules');
  if (existsSync(nested) && statSync(nested).isDirectory()) return nested;
  return null;
}

const HELP = `npm-size — find the space hogs in node_modules

Usage:
  npm-size [options] [path]

Path (default: ./node_modules):
  A project directory (its node_modules is used), or a node_modules
  directory itself.

Options:
  --top <n>       Show the top N packages (default: 15)
  --sort <key>    Sort by "size" (default, largest first) or "name"
  --json          Output JSON instead of the table
  --no-color      Disable ANSI colors
  --no-scoped     Exclude @-prefixed (scoped) packages
  --no-hidden     Exclude hidden (dot-prefixed) entries at any depth
  -h, --help      Show this help
  -v, --version   Show the version

Exit codes:
  0  success
  1  node_modules not found
  2  usage error
`;

export interface MainOptions {
  stdout?: Writable;
  stderr?: Writable;
  cwd?: string;
}

export function main(argv: string[], opts: MainOptions = {}): number {
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;
  const cwd = opts.cwd ?? process.cwd();
  const parsed = parseArgs(argv);

  if (parsed.kind === 'help') {
    stdout.write(HELP);
    return 0;
  }
  if (parsed.kind === 'version') {
    stdout.write(`npm-size v${VERSION}\n`);
    return 0;
  }
  if (parsed.kind === 'error') {
    stderr.write(`npm-size: ${parsed.message}\n\nTry "npm-size --help" for usage.\n`);
    return 2;
  }

  const input = parsed.pathArg ?? './node_modules';
  const nmPath = resolveNodeModules(input, cwd);
  if (nmPath === null) {
    stderr.write(
      `npm-size: node_modules not found (looked for "${resolve(cwd, input)}").\n` +
        `Run "npm install" in the project first, or pass a path to a project directory or a node_modules directory.\n`
    );
    return 1;
  }

  const scanned = scanNodeModules(nmPath, { skipHidden: parsed.noHidden });
  const packages = parsed.noScoped ? scanned.packages.filter((p) => !p.name.startsWith('@')) : scanned.packages;
  const report: ScanResult = {
    packages,
    totalBytes: packages.reduce((sum, p) => sum + p.bytes, 0),
  };

  const color =
    !parsed.noColor &&
    process.env.NO_COLOR === undefined &&
    Boolean((stdout as { isTTY?: boolean }).isTTY);
  const renderOpts = { top: parsed.top, sort: parsed.sort, color };
  stdout.write(parsed.json ? renderJson(report, renderOpts) : renderTable(report, renderOpts));
  return 0;
}

// Entry guard: run only when executed directly (importable for tests).
const invoked = process.argv[1];
if (invoked !== undefined) {
  try {
    if (resolve(invoked).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
      process.exitCode = main(process.argv.slice(2));
    }
  } catch {
    // resolution failed — do not auto-run
  }
}
