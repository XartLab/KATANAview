// SPDX-License-Identifier: AGPL-3.0-only
import { fileURLToPath } from 'node:url'
import { ensureNative } from './native-cache.mjs'

const mode = process.argv[2]
// CI 的产物由 #2501 管理。显式 build:native 仍由 Cargo 核对工具链和依赖。
if ((!mode || !process.env.CI) && !(mode === '--service' && process.env.KATANA_SIM_ASHARE === 'fixture')) {
  const result = await ensureNative(fileURLToPath(new URL('..', import.meta.url)), {
    warmOnly: mode === '--install',
    force: !mode,
  })
  console.log('数据引擎原生模块：' + result)
}
