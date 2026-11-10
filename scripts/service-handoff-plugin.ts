// SPDX-License-Identifier: AGPL-3.0-only
// 开发服务器的插件（pnpm dev 与浏览器测试用）：把独立起的本机服务的地址与 token 交给同源的页面（决策记录 0020）。
// 服务（pnpm dev:service）监听后写下只有当前用户读得了的交接文件（packages/service/src/handoff.ts），这里每次请求现读，
// 服务重启后页面再要一次就是新的。页面向 /__katana/service 发 GET，拿到 { url, token }；token 不进 URL。
// 只在开发服务器与预览服务器里有（apply: 'serve'：`vite dev` 与 `vite preview` 的命令都是 serve），正式构建的产物里没有这条路径，也没有这个插件：
// 浏览器测试跑在打包产物上（#1678），产物由预览服务器给，预览服务器靠 configurePreviewServer 钩子挂同一个中间件。
// 预览的做法照 Vite 的插件 API（vite.dev/guide/api-plugin#configurepreviewserver，2026-11-07 读）。
//
// 谁能读到：同源页面。浏览器发的跨站请求带 Sec-Fetch-Site: cross-site / same-site，直接拒；带 Origin 的也得跟 Host 同源；
// 响应不带 CORS 头，别的来源的网页读不到。DNS 重绑定由开发服务器自己的 Host 检查挡（Vite 的 allowedHosts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { handoffPath, readHandoff } from '../packages/service/src/handoff.ts'

export const SERVICE_ENDPOINT_PATH = '/__katana/service'

type Connect = { use(handler: (request: IncomingMessage, response: ServerResponse, next: () => void) => void): void }

function reply(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}

/** 是不是同源的请求：有 Sec-Fetch-Site 就必须是 same-origin（或用户直接输地址的 none）；有 Origin 就必须跟 Host 一致。 */
export function isSameOrigin(headers: IncomingMessage['headers']): boolean {
  const site = headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false
  const origin = headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === headers.host
  } catch {
    return false
  }
}

function handoffMiddleware(request: IncomingMessage, response: ServerResponse, next: () => void) {
  if (request.url?.split('?')[0] !== SERVICE_ENDPOINT_PATH) return next()
  if (request.method !== 'GET') return reply(response, 405, { error: 'method_not_allowed' })
  if (!isSameOrigin(request.headers)) return reply(response, 403, { error: 'forbidden' })
  readHandoff(handoffPath())
    .then((handoff) =>
      handoff
        ? reply(response, 200, { url: handoff.url, token: handoff.token })
        : reply(response, 404, { error: 'no_service' }),
    )
    // 交接文件的权限不对之类：把原因告诉页面（不含 token），不静默。
    .catch((error: unknown) =>
      reply(response, 500, { error: error instanceof Error ? error.message : 'handoff_failed' }),
    )
}

export function serviceHandoffPlugin() {
  // 不返回 use() 的结果：configurePreviewServer 的返回值若是函数，Vite 会当成「静态文件之后」的钩子去调。
  const install = (server: { middlewares: Connect }) => {
    server.middlewares.use(handoffMiddleware)
  }
  return {
    name: 'katana-service-handoff',
    apply: 'serve' as const,
    configureServer: install,
    configurePreviewServer: install,
  }
}
