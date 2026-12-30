// SPDX-License-Identifier: AGPL-3.0-only
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { expect, it, vi } from 'vite-plus/test'
import { WebSocket, WebSocketServer } from 'ws'
import { createLimiter } from './limiter.ts'
import { pacedAgent } from './paced-agent.ts'

it('建连排队；排队时取消的不占名额，也不会再连上', async () => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(server, 'listening')
  let connected = 0
  server.on('connection', () => (connected += 1))
  const limiter = createLimiter({ capacity: 1, windowMs: 300 })
  const agent = pacedAgent(limiter)
  const connect = () => {
    const ws = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`, { agent })
    ws.on('error', () => {})
    return ws
  }
  const first = connect()
  await once(first, 'open')
  const second = connect()
  await vi.waitFor(() => expect(limiter.state().queued).toBe(1))
  second.terminate()
  await vi.waitFor(() => expect(limiter.state().queued).toBe(0), { timeout: 200 })
  const third = connect()
  await once(third, 'open')
  expect(connected).toBe(2)
  first.terminate()
  third.terminate()
  server.close()
})
