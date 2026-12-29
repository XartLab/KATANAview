// SPDX-License-Identifier: AGPL-3.0-only
import { listenHttp } from '../listen-http.ts'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { routeMonitor } from './route.ts'
import type { AlertsView, MonitorService } from './service.ts'

// 价格告警镜像的读口（GET /monitor/alerts）：带指纹，没变回 304；只给 ui 角色。

let view: AlertsView = { rev: 'aaaa', at: 1, alerts: [], log: [], escalated: [], unjudged: [], faults: {} }
const calls: unknown[] = []
const service = {
  alertsView: () => view,
  act: () => ({ ok: true }),
  setUpdown: (value: unknown) => calls.push({ updown: value }),
  destinations: {
    addEmailDestination: async (input: { name: string }) => {
      calls.push(input)
      if (input.name === 'fails') return { failed: '认证失败' }
      return { id: 'd00000001', name: 'mail', preset: 'email', enabled: true, host: 'smtp.qq.com:465', signed: false }
    },
  },
} as unknown as MonitorService
const servers: Server[] = []

async function serve(role = 'ui') {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '', 'http://x').pathname
    void routeMonitor({ of: () => service }, request, response, path, role, MAIN_PRINCIPAL, {}).then((handled) => {
      if (!handled) {
        response.writeHead(404)
        response.end()
      }
    })
  })
  await listenHttp(server)
  servers.push(server)
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve))
  view = { rev: 'aaaa', at: 1, alerts: [], log: [], escalated: [], unjudged: [], faults: {} }
  calls.length = 0
})

describe('邮件渠道与涨跌约定（#3089）', () => {
  const post = (base: string, path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  it('POST /monitor/destinations/email：字段齐了交给服务，少字段 400', async () => {
    const base = await serve()
    const input = {
      name: 'mail',
      host: 'smtp.qq.com',
      port: 465,
      security: 'ssl',
      from: 'a@qq.com',
      to: 'b@qq.com',
      password: 'x',
    }
    expect((await post(base, '/monitor/destinations/email', input)).status).toBe(200)
    expect(calls[0]).toEqual(input)
    const failed = await post(base, '/monitor/destinations/email', { ...input, name: 'fails' })
    expect([failed.status, await failed.json()]).toEqual([200, { ok: false, reason: '认证失败' }])
    expect((await post(base, '/monitor/destinations/email', { ...input, port: '465' })).status).toBe(400)
    expect((await post(base, '/monitor/destinations/email', { ...input, to: [1] })).status).toBe(400)
  })

  it('POST /monitor/updown：只认 intl 与 cn', async () => {
    const base = await serve()
    expect((await post(base, '/monitor/updown', { updown: 'cn' })).status).toBe(200)
    expect(calls).toEqual([{ updown: 'cn' }])
    expect((await post(base, '/monitor/updown', { updown: 'red' })).status).toBe(400)
  })
})

describe('GET /monitor/alerts', () => {
  it('没带指纹回整份；指纹没变回 304 且没有正文，变了回新的', async () => {
    const base = await serve()
    const first = await fetch(`${base}/monitor/alerts`)
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({
      rev: 'aaaa',
      alerts: [],
      log: [],
      escalated: [],
      unjudged: [],
      faults: {},
    })
    const same = await fetch(`${base}/monitor/alerts?rev=aaaa`)
    expect(same.status).toBe(304)
    expect(await same.text()).toBe('')
    view = { ...view, rev: 'bbbb', at: 2 }
    const changed = await fetch(`${base}/monitor/alerts?rev=aaaa`)
    expect(changed.status).toBe(200)
    expect(await changed.json()).toMatchObject({ rev: 'bbbb', at: 2 })
  })

  it('If-None-Match 也认（带不带引号都行）', async () => {
    const base = await serve()
    expect((await fetch(`${base}/monitor/alerts`, { headers: { 'If-None-Match': '"aaaa"' } })).status).toBe(304)
    expect((await fetch(`${base}/monitor/alerts`, { headers: { 'If-None-Match': 'aaaa' } })).status).toBe(304)
    expect((await fetch(`${base}/monitor/alerts`, { headers: { 'If-None-Match': '"zzzz"' } })).status).toBe(200)
  })

  it('agent 角色一律 403；别的方法不是这个读口', async () => {
    expect((await fetch(`${await serve('agent')}/monitor/alerts`)).status).toBe(403)
    const base = await serve()
    expect((await fetch(`${base}/monitor/alerts`, { method: 'DELETE' })).status).toBe(405)
  })
})
