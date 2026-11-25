#!/usr/bin/env node
// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Checks the code boundaries the licensing and module architecture depend on
// (docs/adr/0001, 0002; CONTRIBUTING.md rules 5 and 7). No dependencies.
//
//   node scripts/check-sdk-boundary.mjs     exit 1 and list violations, if any
//
// 1. Permissive packages (packages/module-sdk, packages/plugin-ui) are MIT and
//    must not depend on or import any AGPL workspace code.
// 2. Built-in modules (modules/*) may only use the public contract: from the
//    workspace they can import @farm-register/module-sdk (and plugin-ui), never
//    the core or app, and never reach outside their own folder.

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PERMISSIVE = ['packages/module-sdk', 'packages/plugin-ui'];
const PERMISSIVE_NAMES = new Set(['@farm-register/module-sdk', '@farm-register/plugin-ui']);
const PERMISSIVE_LICENSES = new Set(['MIT']);
const SOURCE_EXT = /\.(m|c)?(t|j)sx?$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage']);

const SPECIFIER = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]|require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

const violations = [];
const rel = (p) => path.relative(ROOT, p).replaceAll('\\', '/');

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(full);
    else if (SOURCE_EXT.test(entry.name)) yield full;
  }
}

function workspacePackageName(specifier) {
  const m = /^(@farm-register\/[^/]+)/.exec(specifier);
  return m ? m[1] : null;
}

/** Checks one package folder. `allowed(name)` says which workspace packages it may use. */
function checkPackage(dir, allowed, why) {
  const pkgPath = path.join(dir, 'package.json');
  if (!existsSync(pkgPath)) return;
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
    for (const dep of Object.keys(pkg[field] ?? {})) {
      const ws = workspacePackageName(dep);
      if (ws && ws !== pkg.name && !allowed(ws)) {
        violations.push(`${rel(pkgPath)}: ${field} has ${dep} (${why})`);
      }
    }
  }

  for (const file of sourceFiles(dir)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(SPECIFIER)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4];
      const ws = workspacePackageName(spec);
      if (ws && ws !== pkg.name && !allowed(ws)) {
        violations.push(`${rel(file)}: imports ${spec} (${why})`);
      } else if (spec.startsWith('.')) {
        const target = path.resolve(path.dirname(file), spec);
        if (!target.startsWith(dir + path.sep) && target !== dir) {
          violations.push(`${rel(file)}: imports ${spec}, outside ${rel(dir)}/ (${why})`);
        }
      }
    }
  }
  return pkg;
}

for (const p of PERMISSIVE) {
  const dir = path.join(ROOT, p);
  const pkg = checkPackage(dir, (name) => PERMISSIVE_NAMES.has(name), 'permissive packages must not use AGPL workspace code');
  if (!pkg) continue;
  if (!PERMISSIVE_LICENSES.has(pkg.license)) {
    violations.push(`${p}/package.json: license is ${pkg.license ?? 'missing'}, expected MIT`);
  }
  if (!existsSync(path.join(dir, 'LICENSE'))) {
    violations.push(`${p}/: missing its own LICENSE file`);
  }
}

const modulesDir = path.join(ROOT, 'modules');
if (existsSync(modulesDir)) {
  for (const name of readdirSync(modulesDir)) {
    const dir = path.join(modulesDir, name);
    if (statSync(dir).isDirectory()) {
      checkPackage(dir, (n) => PERMISSIVE_NAMES.has(n), 'modules may only use the public module-sdk contract');
    }
  }
}

if (violations.length) {
  console.error(`Boundary check failed (${violations.length}):\n  ${violations.join('\n  ')}`);
  process.exit(1);
}
console.log('Module and SDK boundaries are clean.');
