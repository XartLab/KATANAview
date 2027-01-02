// SPDX-License-Identifier: AGPL-3.0-only
import { fileURLToPath } from 'node:url'
import { ensureNative } from './native-cache.mjs'

const args = new Set(process.argv.slice(2))
if (!args.has('--install') || !process.env.CI) {
  const result = await ensureNative(fileURLToPath(new URL('..', import.meta.url)), {
    warmOnly: args.has('--install'),
    force: args.has('--force'),
    cpuOnly: args.has('--cpu'),
  })
  console.log(`pine-engine native addon: ${result}`)
}
