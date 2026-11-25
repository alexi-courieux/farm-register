#!/usr/bin/env node
// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Checks or adds SPDX licence headers on source files. No dependencies.
//
//   node scripts/license-headers.mjs                 check every tracked/unignored file (exit 1 if any missing)
//   node scripts/license-headers.mjs --fix           add missing headers
//   node scripts/license-headers.mjs [--fix] FILE..  only the given files
//
// Files that can't hold comments (JSON, Markdown, images, SVG) and generated or
// vendored code (node_modules, dist, */generated/, Capacitor's android/ and ios/)
// are skipped. Codegen must emit the header itself. Permissively licensed
// packages get their own SPDX identifier (see LICENSE_BY_PATH).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LICENSE_ID = 'AGPL-3.0-only';
export const COPYRIGHT = 'Farm Register contributors';

// Packages that are NOT under the AGPL (see docs/roadmap.md: closed plugins may
// depend on them).
const LICENSE_BY_PATH = [
  ['packages/plugin-ui/', 'MIT'],
  ['packages/module-sdk/', 'MIT'],
];

// Split so this file's own string literals aren't mistaken for headers by scanners.
const TAG_LICENSE = 'SPDX-' + 'License-Identifier';
const TAG_COPYRIGHT = 'SPDX-' + 'FileCopyrightText';

export function licenseFor(rel) {
  const hit = LICENSE_BY_PATH.find(([prefix]) => rel.startsWith(prefix));
  return hit ? hit[1] : LICENSE_ID;
}

function headerLines(license) {
  return [`${TAG_COPYRIGHT}: ${COPYRIGHT}`, `${TAG_LICENSE}: ${license}`];
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const STYLE_BY_EXT = {
  '.ts': '//', '.tsx': '//', '.mts': '//', '.cts': '//',
  '.js': '//', '.jsx': '//', '.mjs': '//', '.cjs': '//',
  '.go': '//',
  '.css': 'block', '.scss': 'block',
  '.sql': '--',
  '.yml': '#', '.yaml': '#', '.sh': '#', '.toml': '#',
  '.html': 'html',
};

const EXCLUDE = [
  /(^|\/)node_modules\//,
  /(^|\/)dist(-ssr)?\//,
  /(^|\/)generated\//,
  /^app\/(android|ios)\//,
  /\.min\.(js|css)$/,
  /(^|\/)pnpm-lock\.yaml$/, // rewritten by pnpm on every install
];

function styleFor(rel) {
  const base = path.posix.basename(rel);
  if (base === 'Dockerfile' || base.startsWith('Dockerfile.')) return 'docker';
  return STYLE_BY_EXT[path.posix.extname(rel).toLowerCase()] ?? null;
}

function render(style, license, eol) {
  const lines = headerLines(license);
  if (style === 'block') return ['/*', ...lines.map((l) => ` * ${l}`), ' */'].join(eol);
  if (style === 'html') return ['<!--', ...lines.map((l) => `  ${l}`), '-->'].join(eol);
  const p = style === 'docker' ? '#' : style;
  return lines.map((l) => `${p} ${l}`).join(eol);
}

// Lines that must stay first: shebang, HTML doctype, Dockerfile parser directives.
function keepFirst(style, text) {
  const patterns = [/^#![^\n]*\n/];
  if (style === 'html') patterns.push(/^<!doctype[^>]*>[^\S\n]*\r?\n/i);
  if (style === 'docker') patterns.push(/^(#\s*(syntax|escape|check)\s*=[^\n]*\n)+/i);
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return m[0];
  }
  return '';
}

/** Project-relative POSIX path, or null if the file is outside the repo. */
export function relPath(file, root = ROOT) {
  const rel = path.relative(root, path.resolve(root, file));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

export function applies(rel) {
  return rel !== null && styleFor(rel) !== null && !EXCLUDE.some((re) => re.test(rel)) && licenseFor(rel) !== null;
}

/**
 * Returns 'skipped' | 'ok' | 'missing' | 'added' | 'other:<id>'.
 */
export function processFile(file, { fix = false, root = ROOT } = {}) {
  const rel = relPath(file, root);
  if (!applies(rel)) return 'skipped';
  const abs = path.resolve(root, rel);
  if (!existsSync(abs)) return 'skipped';

  let text = readFileSync(abs, 'utf8');
  const bom = text.startsWith('﻿');
  if (bom) text = text.slice(1);

  const expected = licenseFor(rel);
  const head = text.split(/\r?\n/, 15).join('\n');
  const found = head.match(new RegExp(`${TAG_LICENSE}:\\s*(\\S+)`));
  if (found) return found[1] === expected ? 'ok' : `other:${found[1]}`;
  if (!fix) return 'missing';

  const style = styleFor(rel);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const prefix = keepFirst(style, text);
  const body = text.slice(prefix.length).replace(/^(\r?\n)+/, '');
  const out = prefix + render(style, expected, eol) + eol + (body ? eol + body : '');
  writeFileSync(abs, (bom ? '﻿' : '') + out);
  return 'added';
}

function listRepoFiles() {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT });
  return out.toString('utf8').split('\0').filter(Boolean);
}

function main(argv) {
  const fix = argv.includes('--fix');
  const files = argv.filter((a) => a !== '--fix');
  const targets = files.length ? files : listRepoFiles();

  const missing = [];
  const other = [];
  let added = 0;
  for (const f of targets) {
    const status = processFile(path.resolve(f), { fix });
    if (status === 'missing') missing.push(relPath(f));
    else if (status === 'added') { added++; console.log(`added   ${relPath(f)}`); }
    else if (status.startsWith('other:')) other.push({ rel: relPath(f), found: status.slice(6) });
  }

  for (const { rel, found } of other) console.error(`unexpected licence: ${rel} declares ${found}, expected ${licenseFor(rel)}`);
  for (const f of missing) console.error(`missing ${f}`);
  if (missing.length) console.error(`\n${missing.length} file(s) without an SPDX header. Run: node scripts/license-headers.mjs --fix`);
  if (other.length) console.error(`${other.length} file(s) with an unexpected licence: fix them by hand.`);
  if (missing.length || other.length) process.exit(1);
  if (fix) console.log(`${added} header(s) added.`);
  else console.log('All source files have an SPDX licence header.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
