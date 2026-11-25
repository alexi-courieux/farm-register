// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: MIT

/**
 * Public contract between Farm Register and its modules and plugins.
 *
 * This package is MIT licensed and must never import from `@farm-register/core`
 * or any other AGPL code (checked in CI by scripts/check-sdk-boundary.mjs).
 */
export * from './manifest.ts';
export * from './rpc.ts';
