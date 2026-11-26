#!/usr/bin/env node
// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Checks the Go server: formatting (gofmt), go vet, then the tests. No dependencies.
// The database tests start PostgreSQL in Docker (testcontainers) and are skipped,
// with a message, when Docker isn't running.
//
//   node scripts/go-check.mjs            all three
//   node scripts/go-check.mjs -run X     extra arguments go to `go test`

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const server = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server');
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: server, encoding: 'utf8', stdio: cmd === 'gofmt' ? 'pipe' : 'inherit' });
  if (r.error) {
    console.error(`${cmd}: ${r.error.message} (is Go installed and on the PATH?)`);
    process.exit(1);
  }
  return r;
};

const fmt = run('gofmt', ['-l', '.']);
if (fmt.status !== 0 || fmt.stdout.trim()) {
  console.error(`gofmt: these files need \`gofmt -w\`:\n${fmt.stdout}${fmt.stderr}`);
  process.exit(1);
}
for (const args of [['vet', './...'], ['test', ...process.argv.slice(2), './...']]) {
  const r = run('go', args);
  if (r.status !== 0) process.exit(r.status ?? 1);
}
