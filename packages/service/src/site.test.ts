// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SUBPROTOCOL } from '@katanaview/market/wire/protocol'
import { afterAll, afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from './access.ts'
import { SERVICE_NAME } from './protocol.ts'
import { createService, type Service } from './server.ts'
import { createSite, LAUNCH_PATH, LAUNCH_TTL_MS, sessionCookie, SITE_ENDPOINT_PATH, type Site } from './site.ts'
import { getTicket, send, upgrade } from './test-support.ts'

const TOKEN = generateToken()
const root = mkdtempSync(join(tmpdir(), 'katana-site-'))
writeFileSync(join(root, 'index.html'), '<!doctype html><title>KATANA</title>')
mkdirSync(join(root, 'assets'))
writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)')

const running: Service[] = []
let clock = 1_000_000

/** 起一个带网页版的服务：来源固定是 http://127.0.0.1:<端口>（端口先由系统挑，再按它定来源，跟固定端口的效果一样）。 */
async function start(): Promise<{ port: number; site: Site; origin: string }> {
  const probe = createService({ token: TOKEN, allowedOrigins: ['katana://app'], version: '0.0.0' })
  const port = await probe.listen()
  await probe.close()
  const origin = `http://127.0.0.1:${port}`
  const site = createSite({ root, token: TOKEN, now: () => clock })
  const service = createService({ token: TOKEN, allowedOrigins: [origin], version: '1.2.3', site })
  running.push(service)
  await service.listen(port)
  return { port, site, origin }
}

const host = (port: number) => `127.0.0.1:${port}`
const pathOf = (url: string) => {
  const parsed = new URL(url)
  return `${parsed.pathname}${parsed.search}`
}
const sessionFrom = (setCookie: string | string[] | undefined) => {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie
  return header?.split(';')[0] ?? ''
}

/** 打开登录链接，回会话 cookie（「名=值」）。 */
async function login(port: number, site: Site): Promise<string> {
  const reply = await send({ port, path: pathOf(site.launchUrl(port)), headers: { host: host(port) } })
  expect(reply.status).toBe(303)
  expect(reply.headers.location).toBe('/')
  return sessionFrom(reply.headers['set-cookie'])
}

const askEndpoint = (port: number, cookie: string | null, extra: Record<string, string> = {}) =>
  send({
    port,
    path: SITE_ENDPOINT_PATH,
    headers: {
      host: host(port),
      // 浏览器页面是 fetch 发的：Sec-Fetch-Mode 是 cors 或 same-origin，不是 navigate（真浏览器里这条才会露馅）。
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'cors',
      'sec-fetch-dest': 'empty',
      ...(cookie ? { cookie } : {}),
      ...extra,
    },
  })

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('网页版：服务托管界面', () => {
  it('托管界面的静态文件；找不到的路径回 index.html（单页应用）', async () => {
    const { port } = await start()
    const index = await send({ port, path: '/', headers: { host: host(port) } })
    expect(index.status).toBe(200)
    expect(index.body).toContain('<title>KATANA</title>')
    const asset = await send({ port, path: '/assets/app.js', headers: { host: host(port) } })
    expect(asset.status).toBe(200)
    expect(asset.headers['content-type']).toContain('javascript')
    const deep = await send({ port, path: '/workspace/1', headers: { host: host(port) } })
    expect(deep.body).toContain('<title>KATANA</title>')
  })

  it('目录外的文件拿不到', async () => {
    const { port } = await start()
    const reply = await send({ port, path: '/../../etc/passwd', headers: { host: host(port) } })
    expect(reply.body).not.toContain('root:')
  })

  it('Host 不对：403；localhost 的导航跳到 127.0.0.1（来源要固定）', async () => {
    const { port } = await start()
    const evil = await send({ port, path: '/', headers: { host: 'evil.example' } })
    expect(evil.status).toBe(403)
    const local = await send({ port, path: '/workspace?x=1', headers: { host: `localhost:${port}` } })
    expect(local.status).toBe(308)
    expect(local.headers.location).toBe(`http://127.0.0.1:${port}/workspace?x=1`)
  })

  it('登录链接种会话 cookie（HttpOnly、SameSite=Strict），凭它在同源拿到地址与 token', async () => {
    const { port, site, origin } = await start()
    const launch = await send({ port, path: pathOf(site.launchUrl(port)), headers: { host: host(port) } })
    const setCookie = String(launch.headers['set-cookie'])
    expect(setCookie).toContain(`${sessionCookie(port)}=`)
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Strict')
    expect(setCookie).not.toContain(TOKEN)
    const reply = await askEndpoint(port, sessionFrom(launch.headers['set-cookie']))
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toEqual({ url: origin, token: TOKEN })
    expect(reply.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('没有会话、会话是编的：401，不给 token', async () => {
    const { port } = await start()
    for (const cookie of [null, `${sessionCookie(port)}=made-up`]) {
      const reply = await askEndpoint(port, cookie)
      expect(reply.status).toBe(401)
      expect(reply.body).not.toContain(TOKEN)
    }
  })

  it('登录码只能用一次，过期的不认', async () => {
    const { port, site } = await start()
    const path = pathOf(site.launchUrl(port))
    await send({ port, path, headers: { host: host(port) } })
    const again = await send({ port, path, headers: { host: host(port) } })
    expect(again.status).toBe(303)
    expect(again.headers['set-cookie']).toBeUndefined()
    const late = pathOf(site.launchUrl(port))
    clock += LAUNCH_TTL_MS + 1
    const expired = await send({ port, path: late, headers: { host: host(port) } })
    expect(expired.headers['set-cookie']).toBeUndefined()
  })

  it('跨站的页面拿不到 token：Sec-Fetch-Site 不是 same-origin、Origin 不是本来源，都是 403', async () => {
    const { port, site } = await start()
    const cookie = await login(port, site)
    expect((await askEndpoint(port, cookie, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await askEndpoint(port, cookie, { 'sec-fetch-site': 'same-site' })).status).toBe(403)
    expect((await askEndpoint(port, cookie, { origin: 'http://evil.example' })).status).toBe(403)
  })

  it('接口照旧过三关：同源页面的 GET 不带 Origin，凭 Sec-Fetch-Site 按本来源算；没有 token 仍是 401', async () => {
    const { port } = await start()
    const sameOrigin = { host: host(port), 'sec-fetch-site': 'same-origin' }
    const health = await send({ port, path: '/health', headers: { ...sameOrigin, authorization: `Bearer ${TOKEN}` } })
    expect(health.status).toBe(200)
    expect(JSON.parse(health.body).service).toBe(SERVICE_NAME)
    expect((await send({ port, path: '/health', headers: sameOrigin })).status).toBe(401)
    // 不是浏览器（没有 Sec-Fetch-Site）、也没有 Origin：照旧 403。
    const bare = await send({ port, path: '/health', headers: { host: host(port), authorization: `Bearer ${TOKEN}` } })
    expect(bare.status).toBe(403)
  })

  it('会话 cookie 的名字带端口：另一个端口的实例的 cookie 不算', async () => {
    const { port, site } = await start()
    const cookie = await login(port, site)
    expect(cookie.startsWith(`${sessionCookie(port)}=`)).toBe(true)
    const value = cookie.split('=')[1]
    expect((await askEndpoint(port, `${sessionCookie(port + 1)}=${value}`)).status).toBe(401)
  })

  it('开着的实例凭 token 发新的登录链接（再运行一次程序时用）；没有 token 401', async () => {
    const { port, origin } = await start()
    const headers = { host: host(port), origin }
    const denied = await send({ port, path: LAUNCH_PATH, method: 'POST', headers })
    expect(denied.status).toBe(401)
    const reply = await send({
      port,
      path: LAUNCH_PATH,
      method: 'POST',
      headers: { ...headers, authorization: `Bearer ${TOKEN}` },
    })
    expect(reply.status).toBe(200)
    const { url } = JSON.parse(reply.body) as { url: string }
    const launch = await send({ port, path: pathOf(url), headers: { host: host(port) } })
    expect(launch.headers['set-cookie']).toBeDefined()
    expect((await askEndpoint(port, sessionFrom(launch.headers['set-cookie']))).status).toBe(200)
  })

  it('同源页面换票据、升级 WebSocket', async () => {
    const { port, origin } = await start()
    const ticket = await getTicket(port, origin, TOKEN)
    const socket = await upgrade({ port, origin, protocols: [SUBPROTOCOL, `ticket.${ticket}`] })
    expect(socket.opened).toBe(true)
    if (socket.opened) socket.ws.close()
  })
})

/** 服务源码里所有导出的接口路径（`export const XXX_PATH = '/…'`）：新加的接口自动进来，不用在这里登记。 */
function apiPaths(): string[] {
  const here = dirname(fileURLToPath(import.meta.url))
  const found = new Set<string>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
        for (const match of readFileSync(path, 'utf8').matchAll(/export const \w+_PATH = '(\/[^']*)'/g))
          found.add(match[1])
      }
    }
  }
  walk(here)
  return [...found]
}

describe('网页版：接口不被首页吞掉', () => {
  it('源码里每个接口路径：页面 fetch 过来都不是首页；地址栏导航才是首页', async () => {
    const { port } = await start()
    const paths = apiPaths()
    expect(paths.length).toBeGreaterThan(15)
    expect(paths).toContain('/inbox')
    expect(paths).toContain('/connection-list')
    const swallowed: string[] = []
    for (const path of paths) {
      const fetched = await send({
        port,
        path,
        headers: {
          host: host(port),
          'sec-fetch-site': 'same-origin',
          'sec-fetch-mode': 'cors',
          'sec-fetch-dest': 'empty',
        },
      })
      if (fetched.body.includes('<title>KATANA</title>')) swallowed.push(path)
    }
    expect(swallowed).toEqual([])
    const navigated = await send({
      port,
      path: '/inbox',
      headers: { host: host(port), 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
    })
    expect(navigated.body).toContain('<title>KATANA</title>')
  })

  it('带令牌的请求（命令行、脚本）不是导航：没登记过的路径也回接口的 401，不回首页', async () => {
    const { port } = await start()
    const reply = await send({
      port,
      path: '/some-new-endpoint',
      headers: { host: host(port), authorization: 'Bearer wrong' },
    })
    expect(reply.body).not.toContain('<title>KATANA</title>')
  })
})
