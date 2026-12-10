/**
 * Client-bundle preset: the DeepSeek Harness browser loads a plugin by calling
 * `window.__ModuleLoader__.load({ id, factory })`, so the entry is wrapped in a
 * closure factory that receives the loader's `require`.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import type { UserConfig } from 'tsdown'

/** Modules the loader itself provides; these stay external. */
export const PLATFORM_MODULES: readonly string[] = [
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  'zod', '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
]

/** Anything else the harness ships as its own loader row. */
const HARNESS_MODULES = /^@deepseek-ai\/dsh-/u

/**
 * Resolve a stylesheet import from the source tree.
 *
 * `tsc` emits JavaScript only, so `lib/types/<x>.js` imports a stylesheet that
 * stayed behind in `src/`. This rewrites those requests to the file that exists
 * and leaves them to the CSS plugin.
 * @returns the plugin bridging the compiled and source trees.
 */
function stylesheetBridge(): NonNullable<UserConfig['plugins']>[number] {
  return {
    name: 'kanban-stylesheet-bridge',
    resolveId(source: string, importer: string | undefined) {
      if (!source.endsWith('.css') || importer === undefined) return null
      const beside = resolve(dirname(importer), source)
      if (existsSync(beside)) return beside
      const inSource = beside.replace(`${sep}lib${sep}types${sep}`, `${sep}src${sep}`)
      return existsSync(inSource) ? inSource : null
    },
  }
}

/**
 * Build one plugin's two halves.
 * @param packageDir - the package's own directory; its manifest name is the loader id.
 * @param libEntry - the compiled node-half entries.
 * @returns the tsdown configuration for both.
 */
export function clientBundle(packageDir: string, libEntry: readonly string[]): UserConfig[] {
  const id = (JSON.parse(readFileSync(`${packageDir}/package.json`, 'utf8')) as { name: string }).name
  return [
    {
      entry: [...libEntry], outDir: 'lib', format: ['esm'], platform: 'node',
      target: 'es2024', fixedExtension: false, dts: false, clean: false,
    },
    {
      entry: { client: 'lib/types/client/index.js' },
      outDir: 'lib', format: ['cjs'], platform: 'browser', target: 'es2024',
      fixedExtension: false, dts: false, clean: false,
      outputOptions: { entryFileNames: 'client.js' },
      css: { modules: { localsConvention: 'camelCaseOnly' } },
      plugins: [stylesheetBridge()],
      external: (source: string) => PLATFORM_MODULES.includes(source) || HARNESS_MODULES.test(source),
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory: (require) => {`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      footer: 'return module.exports; } });',
    },
  ]
}
