// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Farm Register kernel: event envelope, module registry, permissions, validation
 * and the projection engine (docs/roadmap.md, Phase 1). Pure TypeScript, no I/O:
 * the app stores events and calls these functions.
 */
import { MODULE_API_VERSION } from '@farm-register/module-sdk';

/** Module contract versions this kernel can load. */
export const SUPPORTED_MODULE_API_VERSIONS: readonly number[] = [MODULE_API_VERSION];

export * from './events.ts';
export * from './export-rows.ts';
export * from './ids.ts';
export * from './identifiers.ts';
export * from './paths.ts';
export * from './permissions.ts';
export * from './projection/index.ts';
export * from './register.ts';
export * from './registry.ts';
export * from './reminders.ts';
export * from './schedules.ts';
export * from './validation.ts';
export { CORE_PAYLOAD_SCHEMAS, DEFS_SCHEMA, ENVELOPE_SCHEMA, PERMISSIONS } from './generated/schemas.ts';
