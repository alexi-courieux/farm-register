#!/usr/bin/env node
// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Runs the app's sync tests against the real server (ADR 0010): starts a throwaway PostgreSQL
// in Docker (container farm-e2e-pg, port 55432 on localhost), builds and starts the end-to-end
// server (server/cmd/farm-register-e2e) on a fresh database, runs the tests with
// FARM_E2E_SERVER set, then stops the server. Needs Go and Docker.
//
//   node scripts/sync-test.mjs                 Vitest sync tests and the Playwright sync e2e
//   node scripts/sync-test.mjs -- <command>    any command, with FARM_E2E_SERVER set

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PG = 'farm-e2e-pg';
const PG_URL = 'postgres://postgres:dev@127.0.0.1:55432/postgres?sslmode=disable';
const LISTEN = '127.0.0.1:8099';
const SERVER = `http://${LISTEN}`;
const shell = process.platform === 'win32';

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', shell, ...opts });

function fail(message) {
  console.error(`sync-test: ${message}`);
  process.exit(1);
}

// 1. PostgreSQL in Docker.
const state = run('docker', ['inspect', '-f', '{{.State.Running}}', PG]);
if (state.error || (state.status !== 0 && /not recognized|not found/i.test(state.stderr))) fail('Docker is needed (is it installed and running?)');
if (state.status !== 0) {
  const r = run('docker', ['run', '-d', '--name', PG, '-e', 'POSTGRES_PASSWORD=dev', '-p', '127.0.0.1:55432:5432', 'postgres:18-alpine'], { stdio: 'inherit' });
  if (r.status !== 0) fail('could not start PostgreSQL in Docker');
} else if (state.stdout.trim() !== 'true') {
  if (run('docker', ['start', PG], { stdio: 'inherit' }).status !== 0) fail('could not start the PostgreSQL container');
}
for (let i = 0; ; i++) {
  if (run('docker', ['exec', PG, 'pg_isready', '-U', 'postgres']).status === 0) break;
  if (i > 60) fail('PostgreSQL did not become ready');
  await new Promise((r) => setTimeout(r, 500));
}

// 2. The end-to-end server.
const dir = mkdtempSync(path.join(tmpdir(), 'farm-e2e-'));
const bin = path.join(dir, process.platform === 'win32' ? 'e2e-server.exe' : 'e2e-server');
if (run('go', ['build', '-tags', 'e2e', '-o', bin, './cmd/farm-register-e2e'], { cwd: path.join(ROOT, 'server'), stdio: 'inherit' }).status !== 0) fail('go build failed (is Go installed?)');
const server = spawn(bin, [], { env: { ...process.env, FARM_E2E_DATABASE_URL: PG_URL, FARM_E2E_LISTEN: LISTEN }, stdio: ['ignore', 'inherit', 'inherit'] });
const stop = () => {
  if (!server.killed) server.kill();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // The binary may still be locked for a moment on Windows.
  }
};
process.on('exit', stop);
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${SERVER}/e2e/ready`)).ok) break;
  } catch {
    // Not listening yet.
  }
  if (i > 100 || server.exitCode !== null) fail('the end-to-end server did not start');
  await new Promise((r) => setTimeout(r, 200));
}

// 3. The tests.
const sep = process.argv.indexOf('--');
const commands = sep >= 0 ? [process.argv.slice(sep + 1)] : [['pnpm', '--filter', '@farm-register/app', 'exec', 'vitest', 'run', 'src/data/sync.server.test.ts'], ['pnpm', '--filter', '@farm-register/app', 'exec', 'playwright', 'test', '-c', 'playwright.sync.config.ts']];
let status = 0;
for (const [cmd, ...args] of commands) {
  const r = run(cmd, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, FARM_E2E_SERVER: SERVER } });
  if (r.status !== 0) {
    status = r.status ?? 1;
    break;
  }
}
stop();
process.exit(status);
