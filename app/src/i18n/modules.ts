// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Each module's own strings live in an i18next namespace named `mod.<id>`. */
import type { ModuleManifest } from '@farm-register/module-sdk';
import i18n from './index.ts';

export const moduleNamespace = (moduleId: string) => `mod.${moduleId}`;

export function registerModuleStrings(modules: readonly ModuleManifest[]): void {
  for (const m of modules) {
    for (const [lang, strings] of Object.entries(m.i18n ?? {})) {
      i18n.addResourceBundle(lang, moduleNamespace(m.id), strings, true, true);
    }
  }
}
