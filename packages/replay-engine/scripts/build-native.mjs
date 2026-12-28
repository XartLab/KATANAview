// SPDX-License-Identifier: AGPL-3.0-only
import { fileURLToPath } from 'node:url'
import { ensureNative } from './native-cache.mjs'

const mode = process.argv[2]
if (!mode || !process.env.CI) {
  const result = await ensureNative(fileURLToPath(new URL('..', import.meta.url)), {
    warmOnly: mode === '--install',
    force: mode === '--force',
  })
  console.log('回放撮合原生模块：' + result)
}
