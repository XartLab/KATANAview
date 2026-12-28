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
const service = { alertsView: () => view, act: () => ({ ok: true }) } as unknown as MonitorService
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
