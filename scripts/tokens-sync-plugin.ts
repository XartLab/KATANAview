// SPDX-License-Identifier: AGPL-3.0-only
// 开发服务器的插件：design/tokens.json 或 packages/ui/src/tokens/motion.tokens.json 一改，就重跑 scripts/sync-tokens.mjs 重新生成
// packages/ui/src/tokens/tokens.css，Vite 再按普通 CSS 改动热更新（不刷新页面）。以前 token 只在 `pnpm dev` 启动时同步一次，调样式改一个颜色要重启。
// 只在开发服务器里有（apply: 'serve'）；`pnpm build` 照旧在打包前同步一次。JSON 写到一半解析失败只记一条错误，不停服务器，存好后再同步。

import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite-plus'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SCRIPT = resolve(root, 'scripts/sync-tokens.mjs')
const SOURCES = [resolve(root, 'design/tokens.json'), resolve(root, 'packages/ui/src/tokens/motion.tokens.json')]

export function tokensSyncPlugin(): Plugin {
  return {
    name: 'katana:tokens-sync',
    apply: 'serve',
    configureServer(server) {
      server.watcher.add(SOURCES)
      server.watcher.on('change', (file) => {
        if (!SOURCES.includes(resolve(file))) return
        try {
          execFileSync(process.execPath, [SCRIPT], { stdio: 'pipe' })
          server.config.logger.info('tokens.css 已按 token 源文件重新生成', { timestamp: true })
        } catch (error) {
          const stderr = (error as { stderr?: Buffer }).stderr?.toString().trim()
          server.config.logger.error(`token 同步失败：${stderr || String(error)}`, { timestamp: true })
        }
      })
    },
  }
}
