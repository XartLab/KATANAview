// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { SIM_EPOCH } from '@katanaview/market/sim'
import { type ChannelHandlers } from '@katanaview/market/wire/link'
import type { CompressKind } from '@katanaview/market/wire/compress'
import { generateToken } from './access.ts'
import { createManualClock } from './dev/manual-clock.ts'
import { simAdapter } from './dev/sim-source.ts'
import { createRefreshStore, type RefreshStore } from './refresh/settings.ts'
import { createService, type Service } from './server.ts'
import { createScope } from './sources.ts'
import { connectLink } from './test-support.ts'

// 分时与日 K 的传输压缩（#2926）：页面到本机服务走一条 WebSocket（/ws，JSON 文本帧），不是 HTTP；
// 服务谈成 permessage-deflate 以后，只有这两类通道的帧按设置压，其余照旧不压。
// 用线上的字节数证明：同一份数据，开着压缩收到的字节远少于关着的。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const SIM1 = 'SIM1USDT-PERP.SIM'
const running: Service[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

async function bytesFor(store: RefreshStore, interval: string, limit: number): Promise<{ wire: number; rows: number }> {
  const scope = createScope([simAdapter()], createManualClock(START))
  const service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.2.3',
    hub: { scope: () => scope },
    refresh: store,
  })
  running.push(service)
  const port = await service.listen()
  const { ws, core } = await connectLink(port, ORIGIN, TOKEN)
  expect(ws.extensions).toContain('permessage-deflate')
  const socket = (ws as unknown as { _socket: { bytesRead: number } })._socket
  const before = socket.bytesRead
  let rows = 0
  let finished = false
  const handlers: ChannelHandlers = {
    data: (body) => void (rows += Array.isArray(body) ? body.length : 0),
    status: () => {},
    done: () => void (finished = true),
    error: () => void (finished = true),
  }
  core.link.open('bars.get', { source: 'sim', symbol: SIM1, interval, start: SIM_EPOCH, limit }, handlers)
  const deadline = Date.now() + 8000
  while (!finished && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(finished).toBe(true)
  const wire = socket.bytesRead - before
  ws.terminate()
  return { wire, rows }
}

describe('分时与日 K 的传输压缩', () => {
  it.each([
    ['intraday', 'M1', 2000],
    ['daily', 'D', 200],
  ] as const)('%s 的开关：开着收到的字节远少于关着的，行数一样', async (kind: CompressKind, interval, limit) => {
    const on = await bytesFor(createRefreshStore(), interval, limit)
    const store = createRefreshStore()
    store.update({ compress: { [kind]: false } })
    const off = await bytesFor(store, interval, limit)
    expect(on.rows).toBeGreaterThan(0)
    expect(off.rows).toBe(on.rows)
    expect(off.wire).toBeGreaterThan(on.wire * 2)
  })

  it('一个开关只管自己那一类：关了分时，日 K 照压', async () => {
    const baseline = await bytesFor(createRefreshStore(), 'D', 200)
    const store = createRefreshStore()
    store.update({ compress: { intraday: false } })
    const daily = await bytesFor(store, 'D', 200)
    expect(daily.wire).toBeLessThan(baseline.wire * 1.5)
  })
})
