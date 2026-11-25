#!/usr/bin/env node
// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Generates TypeScript (and later Go) types from the core JSON Schemas in schema/.
// Phase 1 implements this with json-schema-to-typescript; generated files go to
// */generated/ folders, start with the SPDX header, and are never edited by hand.
// CI runs `pnpm codegen` and fails if the generated code differs from what's committed.

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const eventsDir = path.join(SCHEMA_DIR, 'events');

function* jsonFiles(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* jsonFiles(full);
    else if (entry.name.endsWith('.json')) yield full;
  }
}

const schemas = [...jsonFiles(eventsDir)];
if (schemas.length === 0) {
  console.log('codegen: no schemas yet (the envelope and core events arrive in Phase 1). Nothing to generate.');
  process.exit(0);
}

console.error(`codegen: found ${schemas.length} schema(s) but the generator isn't implemented yet (Phase 1).`);
process.exit(1);
