// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// PreToolUse hook (Edit|Write|NotebookEdit): blocks edits to generated code,
// .env files and secret/signing files. Exit 0 with a JSON "deny" decision.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const raw = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
if (!raw) process.exit(0);

const projectDir = (process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()).replace(/\\/g, '/').toLowerCase();
const abs = path.resolve(raw).replace(/\\/g, '/').toLowerCase();
const rel = abs.startsWith(projectDir + '/') ? abs.slice(projectDir.length + 1) : null;
const base = path.posix.basename(abs);

let reason = null;

if (rel && /(^|\/)generated\//.test(rel)) {
  reason = `${rel} is generated from schema/. Edit the JSON Schema / OpenAPI in schema/ instead, then run codegen (task codegen). Ask the schema-steward agent for event changes.`;
} else if (/^\.env(\..+)?$/.test(base) && !/^\.env\.(example|sample|template)$/.test(base)) {
  reason = `${base} may contain real secrets. Only .env.example (with placeholder values) may be edited; ask the user to change real .env files themselves.`;
} else if (/\.(pem|key|p12|pfx|jks|keystore|mobileprovision)$/.test(base) || /^(credentials|secrets?)(\..+)?\.(json|ya?ml|env)$/.test(base)) {
  reason = `${base} looks like a key, certificate, signing keystore or credentials file. These must never be written by Claude or committed to the public AGPL repo; signing material belongs in CI secrets or farm-register-cloud.`;
}

if (reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}
