// SPDX-License-Identifier: AGPL-3.0-only
// 开发服务器的插件：把 @katanaview/ui 的展示页（packages/ui/gallery/ui-gallery.html）挂在 /ui-gallery.html。
// 只在开发服务器里有（apply: 'serve'）：它不是 vite 的构建入口，`pnpm build` 的产物里没有展示页。
// 测试台（e2e/vite.config.ts）把展示页当它的一张页面入口，开发服务器与打包预览的测试台都给（e2e/harness/ui-gallery.html）。

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite-plus'

const PAGE = resolve(fileURLToPath(new URL('..', import.meta.url)), 'packages/ui/gallery/ui-gallery.html')

export function uiGalleryPlugin(): Plugin {
  return {
    name: 'katana:ui-gallery',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split('?')[0] !== '/ui-gallery.html') return next()
        const html = await server.transformIndexHtml(request.url, readFileSync(PAGE, 'utf8'))
        response.setHeader('content-type', 'text/html; charset=utf-8')
        response.end(html)
      })
    },
  }
}
