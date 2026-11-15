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

describe('部件子域：页面', () => {
  it('回页面：CSP 在响应头里，脚本带 nonce 且指向带哈希的入口，只开声明的域名', async () => {
    const reply = await realm(`/p/w-pack/movers/${HASH}`)
    expect(reply.status).toBe(200)
    const csp = String(reply.headers['content-security-policy'])
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1]
    expect(nonce).toBeTruthy()
    expect(csp).toContain('connect-src https://api.example.com')
    expect(csp).toContain(`default-src 'none'`)
    expect(reply.body).toContain(`<script nonce="${nonce}" src="/a/w-pack/${HASH}/dist/a.js"></script>`)
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['x-content-type-options']).toBe('nosniff')
  })

  it('每次请求一个新的 nonce', async () => {
    const nonceOf = async () =>
      /nonce-([^']+)'/.exec(String((await realm(`/p/w-pack/movers/${HASH}`)).headers['content-security-policy']))?.[1]
    expect(await nonceOf()).not.toBe(await nonceOf())
  })

  it('哈希不对、没有这个部件、没有这个包：404', async () => {
    for (const path of [
      `/p/w-pack/movers/${'0'.repeat(64)}`,
      `/p/w-pack/nope/${HASH}`,
      `/p/other/movers/${HASH}`,
      '/p/w-pack/movers',
    ])
      expect((await realm(path)).status, path).toBe(404)
  })
})

describe('部件子域：入口脚本', () => {
  it('回脚本：不可变缓存、nosniff、JS 类型', async () => {
    const reply = await realm(`/a/w-pack/${HASH}/dist/a.js`)
    expect(reply.status).toBe(200)
    expect(reply.body).toBe(CODE)
    expect(reply.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    expect(String(reply.headers['content-type'])).toContain('text/javascript')
    expect(reply.headers['x-content-type-options']).toBe('nosniff')
  })

  it('只出登记过的入口：别的路径、跳出包目录的路径、错的哈希都是 404', async () => {
    for (const path of [
      `/a/w-pack/${HASH}/package.json`,
      `/a/w-pack/${HASH}/../package.json`,
      `/a/w-pack/${HASH}/dist/../package.json`,
      `/a/w-pack/${'1'.repeat(64)}/dist/a.js`,
      `/a/other/${HASH}/dist/a.js`,
    ]) {
      const reply = await realm(path)
      expect(reply.status, path).toBe(404)
      expect(reply.body).not.toContain('"katana"')
    }
  })

  it('登记之后磁盘上的文件被改了：不发改过的内容', async () => {
    await writeFile(join(dir, 'dist', 'a.js'), 'evil()')
    const reply = await realm(`/a/w-pack/${HASH}/dist/a.js`)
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
