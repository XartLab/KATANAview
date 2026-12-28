// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken, MAIN_PRINCIPAL } from '../access.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createRefreshStore } from './settings.ts'

// 行情刷新设置的 HTTP 接口（#2926）：过同样的三关、只给 ui 角色、只写要改的项、格式不对 400 不改。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const JSON_HEADERS = { 'content-type': 'application/json' }

let service: Service | null = null
afterEach(async () => {
  await service?.close()
  service = null
})

async function start(options: { mounted?: boolean } = {}) {
  const store = createRefreshStore()
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.0.0',
    ...(options.mounted === false ? {} : { refresh: store }),
    dev: {
      resolveToken: (token) => (token === 'agent-token' ? { principal: MAIN_PRINCIPAL, role: 'agent' } : null),
      route: async () => false,
    },
  })
  const port = await service.listen()
  const call = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
    send({
      port,
      path: '/refresh/settings',
      method,
      headers: { ...goodHeaders(port, ORIGIN, TOKEN), ...(body === undefined ? {} : JSON_HEADERS), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const json = (reply: { body: string }) => JSON.parse(reply.body) as Record<string, any>
  return { port, call, json, store }
}

describe('/refresh/settings', () => {
  it('GET 回现状：默认值、没有数据目录时 persistent 是假', async () => {
    const { call, json } = await start()
    const reply = await call('GET')
    expect(reply.status).toBe(200)
    expect(json(reply)).toMatchObject({
      persistent: false,
      settings: { realtime: true, quoteSeconds: 5, barSeconds: 10, compress: { intraday: true, daily: true } },
    })
  })

  it('PUT 只改写了的项，回改完的现状，服务里的设置同时变了', async () => {
    const { call, json, store } = await start()
    const reply = await call('PUT', { quoteSeconds: 20, panels: { news: false } })
    expect(reply.status).toBe(200)
    expect(json(reply).settings).toMatchObject({ quoteSeconds: 20, barSeconds: 10, panels: { news: false, all: true } })
    expect(store.get().quoteSeconds).toBe(20)
    expect(json(await call('GET')).settings.quoteSeconds).toBe(20)
  })

  it('格式不对 400，什么也不改，也不回显请求体', async () => {
    const { call, json, store } = await start()
    for (const bad of [{ quoteSeconds: 2 }, { quoteSeconds: 61 }, { realtime: 'off' }, { secret: 'hunter2' }]) {
      const reply = await call('PUT', bad)
      expect(reply.status, JSON.stringify(bad)).toBe(400)
      expect(json(reply).error).toBe('invalid')
      expect(reply.body).not.toContain('hunter2')
    }
    expect(store.get().quoteSeconds).toBe(5)
  })

  it('过同样的关：没有 token 401，Origin 不对 403，agent 角色 403，别的方法 405', async () => {
    const { port, call } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    const at = (extra: Record<string, string>) =>
      send({ port, path: '/refresh/settings', headers: { ...headers, ...extra } })
    expect((await at({ authorization: 'Bearer nope' })).status).toBe(401)
    expect((await at({ origin: 'https://evil.example' })).status).toBe(403)
    expect((await at({ authorization: 'Bearer agent-token' })).status).toBe(403)
    expect((await call('DELETE')).status).toBe(405)
  })

  it('服务没挂这一族接口时 404', async () => {
    const { call } = await start({ mounted: false })
    expect((await call('GET')).status).toBe(404)
  })
})
