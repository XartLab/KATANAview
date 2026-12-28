// SPDX-License-Identifier: AGPL-3.0-only
// 网页版：本机服务自己托管界面（决策记录 0035）。界面与服务同源（http://127.0.0.1:<固定端口>），浏览器的 Local Network Access
// 管不着；token 怎么交给页面照 Jupyter Server 的做法（jupyter_server/auth，2026-10-22 读；只照思路自己写）：
// 启动时给一个一次性的登录链接（/?launch=<码>），浏览器打开它，服务种一个会话 cookie（HttpOnly、SameSite=Strict）再跳回 /，
// 之后页面向同源的 /__katana/service 要地址与 token（与开发服务器的插件同一条路径、同一个形状），凭的是这个 cookie。
// 跟 Jupyter 不同的是：登录码只能用一次、10 分钟过期，用过的链接留在浏览历史里也没用；token 本身仍不进 URL。
//
// 谁能拿到 token：带着会话 cookie 的同源页面。别的网页读不到（不带 CORS 头，Sec-Fetch-Site 不是 same-origin 直接拒）；
// DNS 重绑定由 Host 检查挡（与 access.ts 同一条：只认 127.0.0.1:<端口>，localhost 的导航跳到 127.0.0.1）。
// 这不是对抗本机恶意程序的边界（它能读服务的内存，也能读浏览器的 cookie），同 secrets/vault.ts。
//
// 静态文件用 sirv（Vite 的 preview 也用它）：单页应用的回退（找不到的路径回 index.html）、ETag、MIME 都现成。

import { createHash, randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import sirv from 'sirv'
import { CREDENTIALS_PATH } from './credential-admin.ts'
import { HEALTH_PATH, TICKET_PATH, WS_PATH } from './protocol.ts'

/** 页面向这里要服务的地址与 token；跟开发服务器的插件（scripts/service-handoff-plugin.ts）同一条路径。 */
export const SITE_ENDPOINT_PATH = '/__katana/service'
export const LAUNCH_PARAM = 'launch'
/** 会话 cookie 的名字带端口：cookie 不按端口分，同一个浏览器登记两个实例（--port 换端口）时不互相顶掉。 */
export const sessionCookie = (port: number) => `katana_session_${port}`
/** 已经开着的实例给新的一次性登录链接（POST，凭 token；web.ts 再启动一次时经数据目录里的运行文件来要）。 */
export const LAUNCH_PATH = '/__katana/launch'
/** 登录码多久过期：启动时自动打开浏览器，十分钟足够用户手动复制链接。 */
export const LAUNCH_TTL_MS = 10 * 60_000
/** 同时记住多少个会话（几个浏览器都登记过）：超了丢最旧的。 */
const MAX_SESSIONS = 16

export type Site = {
  /** 是不是网页版要接的请求：GET / HEAD，而且是真实存在的静态文件或页面导航；fetch 发来的接口请求不是。 */
  claims(request: IncomingMessage, pathname: string): boolean
  /** 处理一个 claims 过的请求。port 是服务实际监听的端口。 */
  route(request: IncomingMessage, response: ServerResponse, port: number): void
  /** 新发一个一次性登录链接（每次调用一个新码）。服务在 LAUNCH_PATH 上也发（过了 access.ts 的三关之后）。 */
  launchUrl(port: number): string
}

export type SiteOptions = {
  /** 界面的构建产物目录（有 index.html）。 */
  root: string
  token: string
  now?: () => number
}

/** 服务自己的接口：这些路径不归网页版管，连导航也不给首页。别的接口不用登记，见 claims。 */
const API_PATHS = [HEALTH_PATH, TICKET_PATH, WS_PATH, LAUNCH_PATH]
const API_PREFIXES = [CREDENTIALS_PATH, '/__test/']

/**
 * 界面构建产物里真有的文件（脚本、样式、图片）。接口路径不在清单里登记也不会被当成文件：
 * 反过来判断，新加的接口不用来这里报到。
 */
function isStaticFile(root: string, pathname: string): boolean {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return false
  }
  const base = resolve(root)
  const target = resolve(join(base, decoded))
  if (target !== base && !target.startsWith(base + sep)) return false
  try {
    return statSync(target).isFile()
  } catch {
    return false
  }
}

/** 页面导航（地址栏、刷新、链接）：浏览器会带 Sec-Fetch-Mode: navigate；不是浏览器、没带这个头也没带令牌的请求按导航算。 */
function isNavigation(request: IncomingMessage): boolean {
  const mode = request.headers['sec-fetch-mode']
  if (mode !== undefined) return mode === 'navigate'
  return request.headers.authorization === undefined
}

const digest = (value: string) => createHash('sha256').update(value).digest('base64url')

function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return null
}

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

export function createSite({ root, token, now = Date.now }: SiteOptions): Site {
  const files = sirv(root, { single: true, etag: true, dotfiles: false })
  // 都按摘要存：查表的不是原文。Map 保持插入顺序，最旧的在前。
  const launches = new Map<string, number>()
  const sessions = new Set<string>()

  const redeemLaunch = (code: string): boolean => {
    const at = now()
    for (const [stored, expires] of launches) if (expires <= at) launches.delete(stored)
    const id = digest(code)
    const expires = launches.get(id)
    launches.delete(id)
    return expires !== undefined && expires > at
  }

  const openSession = (): string => {
    const session = randomBytes(32).toString('base64url')
    while (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.values().next().value as string)
    sessions.add(digest(session))
    return session
  }

  const hasSession = (request: IncomingMessage, port: number) => {
    const session = readCookie(request.headers.cookie, sessionCookie(port))
    return session !== null && session !== '' && sessions.has(digest(session))
  }

  return {
    claims(request, pathname) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return false
      if (API_PATHS.includes(pathname) || API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return false
      // 网页版自己的接口（页面 fetch 来要地址与 token）归它，不看是不是导航。
      if (pathname === SITE_ENDPOINT_PATH) return true
      // 只有真实存在的静态文件和页面导航归网页版，其余（fetch、XHR 发来的）一律是接口，交给后面的路由。
      return isStaticFile(root, pathname) || isNavigation(request)
    },
    route(request, response, port) {
      const host = request.headers.host
      const origin = `http://127.0.0.1:${port}`
      const url = new URL(request.url ?? '/', origin)
      // localhost 的导航跳到 127.0.0.1：来源要固定（工作区存在这个来源的本地存储里），跳转本身不带任何东西。
      if (host === `localhost:${port}`) {
        response.writeHead(308, { location: `${origin}${url.pathname}${url.search}` })
        return response.end()
      }
      if (host !== `127.0.0.1:${port}`) return send(response, 403, { error: 'forbidden' })

      if (url.pathname === SITE_ENDPOINT_PATH) {
        const site = request.headers['sec-fetch-site']
        if (site !== undefined && site !== 'same-origin') return send(response, 403, { error: 'forbidden' })
        if (request.headers.origin !== undefined && request.headers.origin !== origin)
          return send(response, 403, { error: 'forbidden' })
        if (!hasSession(request, port)) return send(response, 401, { error: 'no_session' })
        return send(response, 200, { url: origin, token })
      }

      const code = url.searchParams.get(LAUNCH_PARAM)
      if (code !== null) {
        // 用过、过期、伪造的码：照样跳回去（不种 cookie），页面会说「用启动时给的链接打开」。
        const headers: Record<string, string> = { location: '/', 'cache-control': 'no-store' }
        if (redeemLaunch(code))
          headers['set-cookie'] = `${sessionCookie(port)}=${openSession()}; Path=/; HttpOnly; SameSite=Strict`
        response.writeHead(303, headers)
        return response.end()
      }
      files(request, response, () => send(response, 404, { error: 'not_found' }))
    },
    launchUrl(port) {
      const code = randomBytes(24).toString('base64url')
      launches.set(digest(code), now() + LAUNCH_TTL_MS)
      return `http://127.0.0.1:${port}/?${LAUNCH_PARAM}=${code}`
    },
  }
}
