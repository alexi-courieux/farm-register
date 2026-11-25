// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// PostToolUse hook (Edit|Write): after a change in schema/, tells Claude to
// regenerate the TS/Go types and check both sides still compile.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const raw = input.tool_input?.file_path;
if (!raw) process.exit(0);

const projectDirRaw = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const projectDir = projectDirRaw.replace(/\\/g, '/').toLowerCase();
const abs = path.resolve(raw).replace(/\\/g, '/').toLowerCase();
if (!abs.startsWith(projectDir + '/schema/')) process.exit(0);

const hasTaskfile = existsSync(path.join(projectDirRaw, 'Taskfile.yml'));
const action = hasTaskfile
  ? 'Before finishing, run `task codegen`, then check that the workspace type-checks and (if server/ exists) `go build ./...` passes. CI fails if generated code drifts.'
  : 'Codegen is not set up yet (no Taskfile.yml). Note that the */generated/ folders must be regenerated once it exists; do not hand-write those types.';

process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PostToolUse',
    additionalContext: `schema/ changed (${path.basename(raw)}). ${action} Keep event changes backward-compatible (optional fields only, or bump schema_version with an upcaster + ADR).`,
  },
}));
