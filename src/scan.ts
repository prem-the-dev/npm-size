import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { PackageSize, ScanResult } from './types.js';

export interface ScanOptions {
  /** Skip dot-prefixed entries at any depth (--no-hidden). */
  skipHidden?: boolean;
}

function isHidden(name: string): boolean {
  return name.startsWith('.');
}

function listEntries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * Sum the bytes of every regular file under pkgDir, recursing into real
 * directories only. Directory symlinks are never followed, so npm-link /
 * junction-style layouts are not walked (and not double-counted).
 */
function walkPackage(pkgDir: string, skipHidden: boolean): number {
  let total = 0;
  for (const name of listEntries(pkgDir)) {
    if (skipHidden && isHidden(name)) continue;
    const full = join(pkgDir, name);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue; // broken symlink or raced removal
    }
    if (st.isSymbolicLink()) continue; // never follow symlinks
    if (st.isDirectory()) {
      total += walkPackage(full, skipHidden);
    } else if (st.isFile()) {
      total += st.size;
    }
  }
  return total;
}

/**
 * Walk a node_modules directory and attribute every file's bytes to its
 * top-level package (the first path segment under node_modules).
 * - node_modules/a/node_modules/b counts under a
 * - @scope/pkg counts as the single package "@scope/pkg"
 * - .bin and hidden top-level entries are always skipped
 * - with skipHidden, dot-prefixed entries are skipped at any depth
 */
export function scanNodeModules(nodeModulesPath: string, options: ScanOptions = {}): ScanResult {
  const skipHidden = options.skipHidden === true;
  const byName = new Map<string, number>();
  let totalBytes = 0;

  const add = (name: string, bytes: number): void => {
    if (bytes <= 0) return;
    byName.set(name, (byName.get(name) ?? 0) + bytes);
    totalBytes += bytes;
  };

  for (const name of listEntries(nodeModulesPath)) {
    if (name === '.bin' || isHidden(name)) continue; // always skip .bin + hidden top-level entries
    const full = join(nodeModulesPath, name);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) continue;
    if (!st.isDirectory()) {
      if (st.isFile()) add(name, st.size); // stray file directly in node_modules
      continue;
    }
    if (name.startsWith('@')) {
      // scope dir: attribute each child as @scope/child
      for (const sub of listEntries(full)) {
        if (sub === '.bin' || isHidden(sub)) continue;
        const subFull = join(full, sub);
        let subSt;
        try {
          subSt = lstatSync(subFull);
        } catch {
          continue;
        }
        if (subSt.isSymbolicLink()) continue;
        if (subSt.isDirectory()) {
          add(`${name}/${sub}`, walkPackage(subFull, skipHidden));
        } else if (subSt.isFile()) {
          add(`${name}/${sub}`, subSt.size);
        }
      }
    } else {
      add(name, walkPackage(full, skipHidden));
    }
  }

  const packages: PackageSize[] = [...byName.entries()]
    .map(([name, bytes]) => ({ name, bytes }))
    .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  return { packages, totalBytes };
}
