// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: MIT

/**
 * Public contract between Farm Register and its modules and plugins.
 *
 * Phase 1 adds the manifest types, `defineModule()` and the plugin RPC client.
 * This package is MIT licensed and must never import from `@farm-register/core`
 * or any other AGPL code (checked in CI by scripts/check-sdk-boundary.mjs).
 */

/** Version of the module contract. Frozen at 1 after Phase 7/7b (see ADR 0003). */
export const MODULE_API_VERSION = 0;
