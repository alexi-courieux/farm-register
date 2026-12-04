// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Writes a sample farm (`sample-farm.ts`) as a backup file, to restore in the app (Settings › Backup
 * › restore, or on the farm-setup screen). With `--push`, also copies it to the phone's Download folder.
 *
 *   node e2e-android/sample.mjs                       # writes sample-farm.zip here
 *   node e2e-android/sample.mjs --out some/file.zip --push
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const { values: args } = parseArgs({ options: { out: { type: 'string', default: 'sample-farm.zip' }, push: { type: 'boolean', default: false } } });
const vite = await createServer({ root: join(dirname(fileURLToPath(import.meta.url)), '..'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { buildSampleFarm } = await vite.ssrLoadModule('/e2e-android/sample-farm.ts');
  const farm = await buildSampleFarm();
  writeFileSync(args.out, farm.zip);
  process.stdout.write(`${farm.farmName}: ${farm.events} events, ${(farm.zip.length / 1024).toFixed(0)} KiB, written to ${args.out}\n`);
  if (args.push) {
    execFileSync('adb', ['push', args.out, '/sdcard/Download/sample-farm.zip'], { stdio: 'inherit' });
    process.stdout.write('copied to /sdcard/Download/sample-farm.zip on the phone\n');
  }
} finally {
  await vite.close();
}
