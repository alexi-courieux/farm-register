// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// PostToolUse hook (Edit|Write): adds the SPDX licence header to any source
// file Claude writes, using the same logic as scripts/license-headers.mjs.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const file = input.tool_input?.file_path;
if (!file) process.exit(0);

const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const { processFile, licenseFor, relPath } = await import(
  pathToFileURL(path.join(root, 'scripts', 'license-headers.mjs')).href
);

const status = processFile(path.resolve(file), { fix: true, root });
let context = null;
if (status === 'added' || status.startsWith('other:')) {
  const expected = licenseFor(relPath(path.resolve(file), root));
  context = status === 'added'
    ? `Added the SPDX licence header (${expected}) to the top of ${path.basename(file)}. Read the file again before your next Edit to it.`
    : `${path.basename(file)} declares licence ${status.slice(6)}, but files in this location should be ${expected}. Make sure that is intended (ask oss-steward).`;
}

if (context) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: context },
  }));
}
