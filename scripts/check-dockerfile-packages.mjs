#!/usr/bin/env node
// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Checks that deploy/Dockerfile copies the package.json of every workspace package before
// `pnpm install`. One left out isn't linked in the image, and the web app's build fails there
// (and only there) on its imports. No dependencies.
//
//   node scripts/check-dockerfile-packages.mjs     exit 1 and list missing packages, if any

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dockerfile = readFileSync(path.join(ROOT, 'deploy/Dockerfile'), 'utf8');

const dirs = ['app'];
for (const parent of ['packages', 'modules']) {
  for (const entry of readdirSync(path.join(ROOT, parent), { withFileTypes: true })) {
    if (entry.isDirectory() && existsSync(path.join(ROOT, parent, entry.name, 'package.json'))) dirs.push(`${parent}/${entry.name}`);
  }
}

const missing = dirs.filter((dir) => !new RegExp(`^COPY\\s+${dir}/package\\.json\\s`, 'm').test(dockerfile));
if (missing.length > 0) {
  console.error('deploy/Dockerfile must copy these package.json files before `pnpm install`:');
  for (const dir of missing) console.error(`  COPY ${dir}/package.json ${dir}/`);
  process.exit(1);
}
console.log('deploy/Dockerfile copies every workspace package.');
