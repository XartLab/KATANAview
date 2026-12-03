// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken, MAIN_PRINCIPAL } from '../access.ts'
import { createService, type Service, type ServiceOptions } from '../server.ts'
import { createSite } from '../site.ts'
import { goodHeaders, send } from '../test-support.ts'
import type { KitMonitor } from './monitor.ts'

const origin = 'katana://app'
const endpoints = [
  { path: '/kit/status', method: 'GET' },
  { path: '/kit/start', method: 'POST' },
  { path: '/kit/stop', method: 'POST' },
]
const running: Service[] = []
const roots: string[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

async function start(extra: Partial<ServiceOptions> = {}, starting: Promise<void> = Promise.resolve()) {
  const token = generateToken()
  const calls = { starts: 0, snapshots: 0, closes: 0 }
  const snapshot = { status: 'idle' as const, source: 'OKX public' as const, rows: [] }
  const kit: KitMonitor = {
    async start() {
      calls.starts++
      await starting
    },
    snapshot() {
      calls.snapshots++
      return snapshot
    },
    close() {
      calls.closes++
    },
  }
  const service = createService({ token, allowedOrigins: [origin], version: '1', kit, ...extra })
  running.push(service)
  const port = await service.listen()
  return { service, port, headers: goodHeaders(port, origin, token), calls, snapshot }
}

describe('KiT local service routes', () => {
  it('serves snapshots, starts asynchronously, stops, and closes with the service', async () => {
    let finishStart!: () => void
    const pending = new Promise<void>((resolve) => {
      finishStart = resolve
    })
    const { service, port, headers, calls, snapshot } = await start({}, pending)
    const status = await send({ port, path: '/kit/status', headers })
    expect(status.status).toBe(200)
    expect(JSON.parse(status.body)).toEqual(snapshot)
    const started = await send({ port, path: '/kit/start', method: 'POST', headers })
    expect(started.status).toBe(202)
    expect(JSON.parse(started.body)).toEqual(snapshot)
    expect(calls.starts).toBe(1)
    finishStart()
    expect((await send({ port, path: '/kit/stop', method: 'POST', headers })).status).toBe(200)
    expect(calls.closes).toBe(1)
    await service.close()
    expect(calls.closes).toBe(2)
  })

  for (const { path, method } of endpoints) {
    it.each([
      ['missing bearer', { authorization: '' }, 401],
      ['invalid bearer', { authorization: 'Bearer wrong' }, 401],
      ['wrong host', { host: 'evil.example' }, 403],
      ['wrong origin', { origin: 'https://evil.example' }, 403],
    ] as const)(`${method} ${path} rejects %s before touching the monitor`, async (_name, badHeaders, expected) => {
      const { port, headers, calls } = await start()
      const reply = await send({ port, path, method, headers: { ...headers, ...badHeaders } })
      expect(reply.status).toBe(expected)
      expect(calls).toEqual({ starts: 0, snapshots: 0, closes: 0 })
    })

    it.each([
      [MAIN_PRINCIPAL, 'agent'],
      ['other', 'ui'],
    ] as const)(`${method} ${path} refuses principal %s with role %s`, async (principal, role) => {
      const credential = generateToken()
      const { port, headers, calls } = await start({
        dev: {
          resolveToken: (presented) => (presented === credential ? { principal, role } : null),
          route: async () => false,
        },
      })
      const reply = await send({ port, path, method, headers: { ...headers, authorization: `Bearer ${credential}` } })
      expect(reply.status).toBe(403)
      expect(calls).toEqual({ starts: 0, snapshots: 0, closes: 0 })
    })

    it.each(['GET', 'POST', 'PUT', 'DELETE', 'HEAD'].filter((candidate) => candidate !== method))(
      `${path} refuses method %s without touching the monitor`,
      async (wrongMethod) => {
        const { port, headers, calls } = await start()
        const reply = await send({ port, path, method: wrongMethod, headers })
        expect(reply.status).toBe(405)
        expect(reply.headers.allow).toBe(`${method}, OPTIONS`)
        expect(calls).toEqual({ starts: 0, snapshots: 0, closes: 0 })
      },
    )
  }

  it('keeps KiT GETs behind access checks instead of serving the SPA', async () => {
    const root = mkdtempSync(join(tmpdir(), 'katana-kit-routes-'))
    roots.push(root)
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>SPA fixture</title>')
    const { port, headers, calls } = await start({ site: createSite({ root, token: generateToken() }) })
    const page = await send({ port, path: '/', headers })
    expect(page.body).toContain('SPA fixture')
    const unauthorized = await send({ port, path: '/kit/status', headers: { ...headers, authorization: '' } })
    expect(unauthorized.status).toBe(401)
    expect(calls.snapshots).toBe(0)
    const status = await send({ port, path: '/kit/status', headers })
    expect(status.status).toBe(200)
    expect(JSON.parse(status.body).source).toBe('OKX public')
    for (const path of ['/kit/start', '/kit/stop']) {
      expect((await send({ port, path, headers })).status).toBe(405)
    }
    const unknown = await send({ port, path: '/kit/unknown', headers })
    expect(unknown.status).toBe(404)
    expect(JSON.parse(unknown.body)).toEqual({ error: 'not_found' })
    expect(calls.starts).toBe(0)
    expect(calls.closes).toBe(0)
  })
})
