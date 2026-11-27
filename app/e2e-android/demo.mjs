// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Writes the "Démo À faire" backup (demo-reminders.ts), dated from today, and with `--push` copies
 * it to the phone's Download folder over adb, to restore in the app (Add a farm > restore a backup).
 *
 *   node e2e-android/demo.mjs --out demo.zip [--push]
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const { values: args } = parseArgs({ options: { out: { type: 'string', default: 'demo-a-faire.zip' }, push: { type: 'boolean', default: false } } });

const vite = await createServer({ root: join(dirname(fileURLToPath(import.meta.url)), '..'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { buildDemoBackup } = await vite.ssrLoadModule('/e2e-android/demo-reminders.ts');
  const demo = await buildDemoBackup();
  writeFileSync(args.out, demo.zip);
  process.stdout.write(`${demo.farmName}: ${args.out} (${(demo.zip.length / 1024).toFixed(0)} KiB)\n`);
  if (args.push) {
    execFileSync('adb', ['push', args.out, `/sdcard/Download/${basename(args.out)}`], { stdio: 'inherit' });
  }
} finally {
  await vite.close();
}
