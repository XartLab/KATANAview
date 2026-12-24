// SPDX-License-Identifier: AGPL-3.0-only
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite-plus'
import base from './vite.config'

const root = import.meta.dirname
const canvas = 'design/account-board/canvas.js'
const refresh = 'virtual:katana-refresh'

// Vite+ 1.11 的整包开发模式会把两份 HTML 的刷新引导分别放在入口里。
// 共享组件先于入口求值，提前读取了还没初始化的 React Refresh。让两个入口先导入同一个引导模块。
const workbench: Plugin = {
  name: 'katana:bundled-workbench',
  apply: 'serve',
  enforce: 'pre',
  resolveId(id) {
    if (id === refresh) return '\0' + refresh
  },
  load(id) {
    if (id === '\0' + refresh) return react.preambleCode.replace('__BASE__', '/')
  },
  transform(code, id) {
    if (id.includes('html-proxy') && code.includes('injectIntoGlobalHook')) return `import "${refresh}"`
  },
  configureServer(server) {
    // 设计管线在 DOMContentLoaded 读取模板。整包服务没有收录这份普通脚本，仍按原 URL 同步加载。
    server.middlewares.use('/' + canvas, (_req, res) => {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
      res.end(readFileSync(resolve(root, canvas)))
    })
  },
}

export default defineConfig({
  ...base,
  plugins: [...(base.plugins ?? []), workbench],
  server: { ...base.server, warmup: undefined },
  build: {
    ...base.build,
    rolldownOptions: {
      input: { index: resolve(root, 'index.html'), board: resolve(root, 'design/account-board/index.html') },
    },
  },
})
