// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken, MAIN_PRINCIPAL } from '../access.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'

const services: Service[] = []
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()))
})

async function setup() {
  const token = generateToken()
  const other = generateToken()
  let starts = 0
  const service = createService({
    token,
    allowedOrigins: ['katana://app'],
    version: '1',
    kitHistory: {
      start: async () => {
        starts++
      },
      snapshot: () => ({ status: 'idle' as const }),
      close: () => {},
    },
    dev: {
      resolveToken: (presented) => (presented === other ? { principal: MAIN_PRINCIPAL, role: 'agent' } : null),
      route: async () => false,
    },
  })
  services.push(service)
  const port = await service.listen()
  return { port, headers: goodHeaders(port, 'katana://app', token), other, count: () => starts }
}

describe('KiT history routes', () => {
  it('only lets the authenticated main UI start the isolated study', async () => {
    const { port, headers, other, count } = await setup()
    for (const bad of [
      { ...headers, authorization: '' },
      { ...headers, host: 'evil.example' },
      { ...headers, origin: 'https://evil.example' },
      { ...headers, authorization: `Bearer ${other}` },
    ]) {
      expect((await send({ port, path: '/kit/history/start', method: 'POST', headers: bad })).status).not.toBe(202)
    }
    expect(count()).toBe(0)
    expect((await send({ port, path: '/kit/history/start', method: 'GET', headers })).status).toBe(405)
    expect((await send({ port, path: '/kit/history/status', method: 'POST', headers })).status).toBe(405)
    expect((await send({ port, path: '/kit/history/status', headers })).status).toBe(200)
    expect((await send({ port, path: '/kit/history/start', method: 'POST', headers })).status).toBe(202)
    expect(count()).toBe(1)
  })
})
