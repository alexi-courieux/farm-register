// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Plugin code of the built-in modules, bundled at build time into one script each
 * (plugin-scripts.ts) and loaded only when its tab opens. Installed plugins will bring theirs
 * in their package (roadmap Phase 8).
 */
const BUILT_IN_CODE: Readonly<Record<string, Readonly<Record<string, () => Promise<{ default: string }>>>>> = {
  dairy: { curve: () => import('@farm-register/module-dairy/ui/curve?plugin-script') },
};

export async function loadPluginCode(moduleId: string, entry: string): Promise<string | undefined> {
  const load = BUILT_IN_CODE[moduleId]?.[entry];
  return load ? (await load()).default : undefined;
}
