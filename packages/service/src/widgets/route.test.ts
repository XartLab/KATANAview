// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createPackRegistry } from '../packs/registry.ts'
import type { PackRegistry } from '../packs/types.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { widgetsCategory } from './category.ts'
import { createWidgetsService } from './route.ts'

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const CODE = 'document.getElementById("root").textContent = "hi"'
const HASH = createHash('sha256').update(CODE).digest('hex')
const LABEL = 'w-0123456789abcdef'

let dir = ''
let registry: PackRegistry
let service: Service
let port = 0
const realm = (path: string, host = `${LABEL}.localhost:${port}`) => send({ port, path, headers: { host } })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'katana-widget-route-'))
  await mkdir(join(dir, 'dist'))
  await writeFile(join(dir, 'dist', 'a.js'), CODE)
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'w-pack',
      version: '1.0.0',
      katana: {
        id: 'w-pack',
        version: '1.0.0',
        api: '1',
        markets: [],
        permissions: { network: ['api.example.com'], runner: [] },
        contributes: { widgets: [{ id: 'movers', name: 'Movers', entry: 'dist/a.js' }] },
      },
    }),
  )
  registry = createPackRegistry()
  registry.registerCategory(widgetsCategory)
  await registry.load(dir, { confirmed: { network: ['api.example.com'], runner: [] } })
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1',
    widgets: createWidgetsService(registry),
  })
  port = await service.listen()
})
afterEach(async () => {
  await service.close()
  await rm(dir, { recursive: true, force: true })
})

const scriptHashes = (csp: string) =>
  [...(/script-src ([^;]+)/.exec(csp)?.[1] ?? '').matchAll(/'sha256-([^']+)'/g)].map((match) => match[1])

describe('部件子域：页面', () => {
  it('回页面：入口内联，CSP 在响应头里，script-src 是内联脚本的哈希，只开声明的域名', async () => {
    const reply = await realm(`/p/w-pack/movers/${HASH}`)
    expect(reply.status).toBe(200)
    const csp = String(reply.headers['content-security-policy'])
    expect(csp).toContain('connect-src https://api.example.com')
    expect(csp).toContain(`default-src 'none'`)
    expect(csp).not.toContain('nonce')
    expect(reply.body).toContain(`<script>${CODE}</script>`)
    expect(reply.body).not.toMatch(/<script[^>]*\ssrc=/)
    // 页面里每一段内联脚本的哈希都在 script-src 里，且只有这些。
    const inline = [...reply.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!)
    expect(inline).toHaveLength(2)
    expect(scriptHashes(csp).sort()).toEqual(
      inline.map((text) => createHash('sha256').update(text).digest('base64')).sort(),
    )
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['x-content-type-options']).toBe('nosniff')
  })

  it('哈希不对、没有这个部件、没有这个包：404', async () => {
    for (const path of [
      `/p/w-pack/movers/${'0'.repeat(64)}`,
      `/p/w-pack/nope/${HASH}`,
      `/p/other/movers/${HASH}`,
      '/p/w-pack/movers',
      `/a/w-pack/${HASH}/dist/a.js`,
    ])
      expect((await realm(path)).status, path).toBe(404)
  })

  it('登记之后磁盘上的文件被改了：不发改过的内容', async () => {
    await writeFile(join(dir, 'dist', 'a.js'), 'evil()')
    const reply = await realm(`/p/w-pack/movers/${HASH}`)
    expect(reply.status).toBe(404)
    expect(reply.body).not.toContain('evil')
  })
})

describe('主接口与部件子域互不相通', () => {
  it('部件子域够不到主接口：健康检查、列表、票据都是 404，不要 token 也不泄露', async () => {
    for (const path of ['/health', '/widgets', '/ticket', '/data-sources'])
      expect((await realm(path)).status, path).toBe(404)
  })

  it('不是 w-<16 位十六进制>.localhost:<端口> 的 Host：走主接口的三关（403）', async () => {
    for (const host of [
      `w-xyz.localhost:${port}`,
      `${LABEL}.localhost:${port + 1}`,
      `${LABEL}.evil.com:${port}`,
      `localhost:${port}`,
    ])
      expect((await realm(`/p/w-pack/movers/${HASH}`, host)).status, host).toBe(403)
  })

  it('主接口（Host 是 127.0.0.1）拿不到部件页', async () => {
    const reply = await send({ port, path: `/p/w-pack/movers/${HASH}`, headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(reply.status).toBe(404)
    expect(reply.headers['content-security-policy']).toBeUndefined()
  })

  it('子域只收 GET 与 HEAD', async () => {
    const reply = await send({
      port,
      method: 'POST',
      path: `/p/w-pack/movers/${HASH}`,
      headers: { host: `${LABEL}.localhost:${port}` },
    })
    expect(reply.status).toBe(405)
  })
})

describe('GET /widgets', () => {
  it('要 token；带了回登记表里的部件，含哈希与联网域名', async () => {
    const without = goodHeaders(port, ORIGIN, TOKEN)
    delete without.authorization
    expect((await send({ port, path: '/widgets', headers: without })).status).toBe(401)
    const reply = await send({ port, path: '/widgets', headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toEqual([
      {
        pack: 'w-pack',
        id: 'movers',
        name: 'Movers',
        entry: 'dist/a.js',
        hash: HASH,
        network: ['api.example.com'],
        version: '1.0.0',
      },
    ])
  })

  it('卸载之后列表空了、页面也没了', async () => {
    await registry.unload('w-pack')
    const reply = await send({ port, path: '/widgets', headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(JSON.parse(reply.body)).toEqual([])
    expect((await realm(`/p/w-pack/movers/${HASH}`)).status).toBe(404)
  })
})

describe('两张登记表（开发入口：主范围的包与测试车道的夹具包，#2272）', () => {
  const OTHER = 'document.getElementById("root").textContent = "other"'
  const OTHER_HASH = createHash('sha256').update(OTHER).digest('hex')
  let otherDir = ''
  let other: PackRegistry
  let both: Service
  let bothPort = 0

  beforeEach(async () => {
    otherDir = await mkdtemp(join(tmpdir(), 'katana-widget-route-other-'))
    await mkdir(join(otherDir, 'dist'))
    await writeFile(join(otherDir, 'dist', 'b.js'), OTHER)
    await writeFile(
      join(otherDir, 'package.json'),
      JSON.stringify({
        name: 'o-pack',
        version: '2.0.0',
        katana: {
          id: 'o-pack',
          version: '2.0.0',
          api: '1',
          markets: [],
          permissions: { network: [], runner: [] },
          contributes: { widgets: [{ id: 'table', name: 'Table', entry: 'dist/b.js' }] },
        },
      }),
    )
    other = createPackRegistry()
    other.registerCategory(widgetsCategory)
    await other.load(otherDir, { confirmed: { network: [], runner: [] } })
    both = createService({
      token: TOKEN,
      allowedOrigins: [ORIGIN],
      version: '1',
      widgets: createWidgetsService([registry, other]),
    })
    bothPort = await both.listen()
  })
  afterEach(async () => {
    await both.close()
    await other.dispose()
    await rm(otherDir, { recursive: true, force: true })
  })

  it('列表是两张表的并集；两张表里的包各自出自己的页面', async () => {
    const reply = await send({ port: bothPort, path: '/widgets', headers: goodHeaders(bothPort, ORIGIN, TOKEN) })
    expect(JSON.parse(reply.body).map((item: { pack: string; id: string }) => `${item.pack}/${item.id}`)).toEqual([
      'w-pack/movers',
      'o-pack/table',
    ])
    const host = `${LABEL}.localhost:${bothPort}`
    const first = await send({ port: bothPort, path: `/p/w-pack/movers/${HASH}`, headers: { host } })
    const second = await send({ port: bothPort, path: `/p/o-pack/table/${OTHER_HASH}`, headers: { host } })
    expect([first.status, second.status]).toEqual([200, 200])
    expect(second.body).toContain(OTHER)
  })

  it('两张表有同一个 包/部件：列表只出一条（先到的赢，主范围优先）', async () => {
    // 把同一个包目录也装进第二张表（测试车道的夹具包与主范围的包同 id 的情形）。
    await other.load(dir, { confirmed: { network: ['api.example.com'], runner: [] } })
    const reply = await send({ port: bothPort, path: '/widgets', headers: goodHeaders(bothPort, ORIGIN, TOKEN) })
    const names = JSON.parse(reply.body).map((item: { pack: string; id: string }) => `${item.pack}/${item.id}`)
    expect(names).toEqual(['w-pack/movers', 'o-pack/table'])
  })
})
