// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Farm Register kernel: event envelope, module registry, permissions,
 * projection engine and validation. Built in Phase 1 (see docs/roadmap.md).
 */
import { MODULE_API_VERSION } from '@farm-register/module-sdk';

/** Module contract versions this kernel can load. */
export const SUPPORTED_MODULE_API_VERSIONS: readonly number[] = [MODULE_API_VERSION];
