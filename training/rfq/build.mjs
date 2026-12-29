// SPDX-License-Identifier: AGPL-3.0-only
import { build } from 'vite'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
export async function buildDesk(outDir, preview = false) {
  await build({
    configFile: false,
    root,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    base: './',
    mode: preview ? 'rfq-preview' : 'rfq-local',
    build: {
      outDir,
      target: 'es2022',
      emptyOutDir: outDir === join(root, 'dist', preview ? 'preview' : 'local'),
      assetsInlineLimit: 0,
    },
  })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const preview = process.argv.includes('--preview')
  await buildDesk(join(root, 'dist', preview ? 'preview' : 'local'), preview)
}
