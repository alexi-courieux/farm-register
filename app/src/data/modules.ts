// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Built-in modules shipped with the app. Runtime-installed plugins arrive in Phase 8. */
import { cattleModule } from '@farm-register/module-cattle';
import { dairyModule } from '@farm-register/module-dairy';
import { frModule } from '@farm-register/module-fr';
import { goatModule } from '@farm-register/module-goat';
import { stockModule } from '@farm-register/module-stock';
import type { ModuleManifest } from '@farm-register/module-sdk';

export const BUILT_IN_MODULES: readonly ModuleManifest[] = [goatModule, cattleModule, frModule, dairyModule, stockModule];

export const SPECIES_MODULES = ['goat', 'cattle'] as const;
export const COUNTRY_MODULES = ['fr'] as const;
export const PRODUCTION_MODULES = ['dairy'] as const;
/** Modules for the running of the farm (stock of feed and medicines). */
export const FARM_MODULES = ['stock'] as const;
