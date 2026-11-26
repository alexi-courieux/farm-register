// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Runs the Gradle wrapper in android/ with the given arguments, on any OS:
 * `gradlew.bat` on Windows, `./gradlew` elsewhere. A bare `gradlew` in a package.json script
 * fails on Windows when cmd doesn't search the current directory, and on Unix.
 *   node scripts/gradlew.mjs assembleDebug
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const androidDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'android');
const windows = process.platform === 'win32';
const wrapper = join(androidDir, windows ? 'gradlew.bat' : 'gradlew');

// A .bat file needs a shell on Windows (Node refuses to spawn it directly since CVE-2024-27980).
const result = spawnSync(windows ? `"${wrapper}"` : wrapper, process.argv.slice(2), {
  cwd: androidDir,
  stdio: 'inherit',
  shell: windows,
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
