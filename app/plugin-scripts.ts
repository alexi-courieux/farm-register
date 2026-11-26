// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Vite plugin: `import code from '<file>?plugin-script'` gives the file bundled into one
 * self-contained script (an IIFE, as a string). The app puts it inline in a sandboxed iframe
 * whose policy allows no network at all, so built-in plugin code runs exactly like a
 * third-party plugin's `code.js` will (roadmap Phase 7 and 8).
 */
import { build, type Plugin, type Rollup } from 'vite';

const SUFFIX = '?plugin-script';

export function pluginScripts(): Plugin {
  return {
    name: 'farm-register:plugin-scripts',
    async resolveId(source, importer) {
      if (!source.endsWith(SUFFIX)) return null;
      const resolved = await this.resolve(source.slice(0, -SUFFIX.length), importer, { skipSelf: true });
      return resolved ? `${resolved.id}${SUFFIX}` : null;
    },
    async load(id) {
      if (!id.endsWith(SUFFIX)) return null;
      const entry = id.slice(0, -SUFFIX.length);
      this.addWatchFile(entry);
      const result = (await build({
        configFile: false,
        logLevel: 'silent',
        build: {
          write: false,
          minify: true,
          lib: { entry, formats: ['iife'], name: 'farmRegisterPlugin', fileName: () => 'plugin.js' },
          rolldownOptions: { output: { inlineDynamicImports: true } },
        },
      })) as Rollup.RollupOutput | Rollup.RollupOutput[];
      const output = Array.isArray(result) ? result[0] : result;
      const chunk = output?.output.find((o): o is Rollup.OutputChunk => o.type === 'chunk');
      if (!chunk) throw new Error(`plugin-script: nothing built from ${entry}`);
      return `export default ${JSON.stringify(chunk.code)};`;
    },
  };
}
