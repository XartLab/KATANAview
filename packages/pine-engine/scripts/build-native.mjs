// SPDX-License-Identifier: AGPL-3.0-only
import { fileURLToPath } from 'node:url'
import { ensureNative } from './native-cache.mjs'

const mode = process.argv[2]
// CI 的产物由工作流统一构建并下载。显式 build:native 仍由 Cargo 核对工具链和依赖。
if (!mode || !process.env.CI) {
  try {
    const result = await ensureNative(fileURLToPath(new URL('..', import.meta.url)), {
      warmOnly: mode === '--install',
      force: !mode,
    })
    console.log('Pine 原生引擎模块：' + result)
  } catch (error) {
    // 无原生工具链时，本机服务仍正常启动，参数地图自动静默回退浏览器 WASM 引擎。
    if (mode === '--service') {
      console.warn('Pine 原生引擎未就绪，已跳过构建：', error instanceof Error ? error.message : String(error))
    } else {
      throw error
    }
  }
}
