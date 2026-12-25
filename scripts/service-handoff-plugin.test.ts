// SPDX-License-Identifier: AGPL-3.0-only
import { listenHttp } from '../packages/service/src/listen-http.ts'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { writeHandoff } from '../packages/service/src/handoff.ts'
import { isSameOrigin, serviceHandoffPlugin, SERVICE_ENDPOINT_PATH } from './service-handoff-plugin.ts'

type Middleware = (request: IncomingMessage, response: ServerResponse, next: () => void) => void

let root = ''
let server: Server | null = null
const previous = process.env.KATANA_SERVICE_HANDOFF

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-plugin-test-'))
  process.env.KATANA_SERVICE_HANDOFF = join(root, 'run', 'service.json')
})
afterEach(async () => {
  if (previous === undefined) delete process.env.KATANA_SERVICE_HANDOFF
  else process.env.KATANA_SERVICE_HANDOFF = previous
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = null
  await rm(root, { recursive: true, force: true })
})

/** 把插件的中间件挂到一个真的 HTTP 服务器上，再发请求。 */
async function ask(
  options: {
    method?: string
    path?: string
    headers?: Record<string, string>
    hook?: 'configureServer' | 'configurePreviewServer'
  } = {},
) {
  const handlers: Middleware[] = []
  serviceHandoffPlugin()[options.hook ?? 'configureServer']({
    middlewares: { use: (handler) => void handlers.push(handler) },
  })
  server = createServer((req, res) =>
    handlers[0](req, res, () => {
      res.writeHead(418)
      res.end('next')
    }),
  )
  await listenHttp(server)
  const port = (server.address() as AddressInfo).port
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const outgoing = request(
      {
        host: '127.0.0.1',
        port,
        path: options.path ?? SERVICE_ENDPOINT_PATH,
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (response) => {
        let body = ''
        response.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')))
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body, headers: response.headers }))
      },
    )
    outgoing.on('error', reject)
    outgoing.end()
  })
}

describe('开发服务器交出本机服务地址的插件', () => {
  it('服务写了交接文件：同源 GET 拿到 { url, token }，不缓存', async () => {
    await writeHandoff(process.env.KATANA_SERVICE_HANDOFF!, {
      url: 'http://127.0.0.1:5000',
      token: 'x'.repeat(43),
      pid: 1,
    })
    const reply = await ask({ headers: { 'sec-fetch-site': 'same-origin' } })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toEqual({ url: 'http://127.0.0.1:5000', token: 'x'.repeat(43) })
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('预览服务器（浏览器测试跑打包产物，#1678）挂同一个中间件：同源 GET 拿到 { url, token }', async () => {
    await writeHandoff(process.env.KATANA_SERVICE_HANDOFF!, {
      url: 'http://127.0.0.1:5000',
      token: 'y'.repeat(43),
      pid: 1,
    })
    const reply = await ask({ hook: 'configurePreviewServer', headers: { 'sec-fetch-site': 'same-origin' } })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toEqual({ url: 'http://127.0.0.1:5000', token: 'y'.repeat(43) })
    const cross = await ask({ hook: 'configurePreviewServer', headers: { 'sec-fetch-site': 'cross-site' } })
    expect(cross.status).toBe(403)
  })

  it('没有交接文件（服务没起）：404', async () => {
    expect((await ask()).status).toBe(404)
  })

  it('跨站请求：403，不管有没有交接文件', async () => {
    await writeHandoff(process.env.KATANA_SERVICE_HANDOFF!, {
      url: 'http://127.0.0.1:5000',
      token: 'x'.repeat(43),
      pid: 1,
    })
    for (const site of ['cross-site', 'same-site']) {
      const reply = await ask({ headers: { 'sec-fetch-site': site } })
      expect(reply.status, site).toBe(403)
      expect(reply.body).not.toContain('x'.repeat(43))
    }
  })

  it('别的路径放行给开发服务器，非 GET 拒绝', async () => {
    expect((await ask({ path: '/index.html' })).status).toBe(418)
    expect((await ask({ method: 'POST' })).status).toBe(405)
  })

  it('同源判断：Sec-Fetch-Site 与 Origin 都看', () => {
    expect(isSameOrigin({ host: 'localhost:5173' })).toBe(true)
    expect(isSameOrigin({ host: 'localhost:5173', 'sec-fetch-site': 'none' })).toBe(true)
    expect(isSameOrigin({ host: 'localhost:5173', origin: 'http://localhost:5173' })).toBe(true)
    expect(isSameOrigin({ host: 'localhost:5173', origin: 'http://evil.example' })).toBe(false)
    expect(isSameOrigin({ host: 'localhost:5173', origin: 'not a url' })).toBe(false)
    expect(isSameOrigin({ host: 'localhost:5173', 'sec-fetch-site': 'cross-site' })).toBe(false)
  })
})
