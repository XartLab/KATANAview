import { describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createService } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import type { KitMonitor } from './monitor.ts'

const origin = 'katana://app'

describe('KiT local service routes', () => {
  it('protects snapshots and start/stop behind the existing service access gate', async () => {
    const token = generateToken()
    let starts = 0
    let closes = 0
    const kit: KitMonitor = {
      async start() {
        starts++
      },
      close() {
        closes++
      },
      snapshot: () => ({ status: 'idle', source: 'OKX public', rows: [] }),
    }
    const service = createService({ token, allowedOrigins: [origin], version: '1', kit })
    const port = await service.listen()
    try {
      const headers = goodHeaders(port, origin, token)
      expect(
        (await send({ port, path: '/kit/status', headers: { ...headers, authorization: 'Bearer wrong' } })).status,
      ).toBe(401)
      expect(starts).toBe(0)
      const status = await send({ port, path: '/kit/status', headers })
      expect(status.status).toBe(200)
      expect(JSON.parse(status.body).source).toBe('OKX public')
      expect((await send({ port, path: '/kit/start', method: 'POST', headers })).status).toBe(202)
      expect(starts).toBe(1)
      expect((await send({ port, path: '/kit/stop', method: 'POST', headers })).status).toBe(200)
      expect(closes).toBe(1)
      expect((await send({ port, path: '/kit/start', method: 'GET', headers })).status).toBe(405)
    } finally {
      await service.close()
    }
    expect(closes).toBe(2)
  })
})
