// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createService } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { TradeWindowLimit } from '../warehouse/trade-archive.ts'
import { createMainDataStatus } from './route.ts'
import { parseTradeWindow, parsePriorItems, PRIOR_BATCH_MAX, priorTrades } from './trade-price.ts'

const archive = (rows: Record<string, { time: number; price: number }[]>, calls: unknown[][] = []) => ({
  trades: async (instrument: string, start: number, end: number) => {
    calls.push([instrument, start, end])
    return (rows[instrument] ?? [])
      .filter((row) => row.time >= start && row.time <= end)
      .map((row, i) => ({ id: String(i), time: row.time, price: row.price, amount: 1, side: 'buy' as const }))
  },
})

it('取这一刻之前 5 秒内最近的一笔，成交之后的不要，读的范围只到这一刻之前', async () => {
  const calls: unknown[][] = []
  const source = archive(
    {
      'BTCUSDT-PERP.OKX': [
        { time: 94_000, price: 99 },
        { time: 96_000, price: 100.1 },
        { time: 99_999, price: 100.2 },
        { time: 100_000, price: 150 },
        { time: 101_000, price: 160 },
      ],
    },
    calls,
  )
  const [hit, old, other] = await priorTrades(source, [
    { instrument: 'BTCUSDT-PERP.OKX', at: 100_000 },
    { instrument: 'BTCUSDT-PERP.OKX', at: 90_000 },
    { instrument: 'ETHUSDT-PERP.OKX', at: 100_000 },
  ])
  expect(hit).toEqual({ instrument: 'BTCUSDT-PERP.OKX', at: 100_000, price: '100.2', time: 99_999 })
  expect(old).toMatchObject({ price: null, time: null })
  expect(other).toMatchObject({ price: null })
  expect(calls[0]).toEqual(['BTCUSDT-PERP.OKX', 95_000, 99_999])
})

it('请求体：一次最多 50 个，品种和时刻都要合规', () => {
  expect(parsePriorItems({ items: [{ instrument: 'A.OKX', at: 5 }] })).toEqual([{ instrument: 'A.OKX', at: 5 }])
  expect(parsePriorItems({ items: [] })).toBeNull()
  expect(parsePriorItems({ items: [{ instrument: '', at: 5 }] })).toBeNull()
  expect(parsePriorItems({ items: [{ instrument: 'A', at: 1.5 }] })).toBeNull()
  expect(
    parsePriorItems({ items: Array.from({ length: PRIOR_BATCH_MAX + 1 }, () => ({ instrument: 'A', at: 1 })) }),
  ).toBeNull()
})

it('执行窗口按闭区间读取，允许同一毫秒，最多七天', () => {
  const input = { instrument: '600000.XSHG', start: 1, end: 1 + 7 * 86_400_000 }
  expect(parseTradeWindow(input)).toEqual(input)
  expect(parseTradeWindow({ ...input, end: 1 })).toMatchObject({ start: 1, end: 1 })
  for (const patch of [
    { instrument: '' },
    { instrument: ' ' },
    { instrument: 'A'.repeat(129) },
    { start: -1 },
    { end: 0 },
    { start: 0.25 },
    { start: '1' },
    { end: Infinity },
    { end: input.end + 1 },
  ])
    expect(parseTradeWindow({ ...input, ...patch })).toBeNull()
})

it('区间接口只读当前界面所属存档，不跨车道，超限整次返回 413', async () => {
  const origin = 'katana://app'
  const token = generateToken(),
    lane = generateToken(),
    agent = generateToken()
  const calls: string[] = []
  const input = { instrument: '600000.XSHG', start: 1, end: 1 + 7 * 86_400_000 }
  const trade = { id: '41', time: 2, price: 25, amount: 100, side: 'buy' as const }
  const service = createService({
    token,
    version: '1.0.0',
    allowedOrigins: [origin],
    dev: {
      route: async () => false,
      resolveToken: (key) =>
        key === lane ? { principal: 'lane', role: 'ui' } : key === agent ? { principal: 'lane', role: 'agent' } : null,
    },
    dataStatus: createMainDataStatus({
      warehouse: Promise.resolve(null),
      sourceOf: () => undefined,
      trades: {
        trades: async () => [],
        async window(instrument, start, end) {
          calls.push(instrument)
          if (instrument === 'overflow') throw new TradeWindowLimit()
          if (instrument === 'unknown') return null
          expect({ instrument, start, end }).toEqual(input)
          return { trades: [trade], coverage: null }
        },
      },
    }),
  })
  try {
    const port = await service.listen()
    const query = (body: unknown, credential = token, method = 'POST') =>
      send({
        port,
        path: '/data-status/trades/window',
        method,
        headers: { ...goodHeaders(port, origin, credential), 'content-type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      })
    expect((await query(input, token, 'GET')).status).toBe(405)
    expect((await query(input, agent)).status).toBe(403)
    expect((await query({ ...input, end: input.end + 1 })).status).toBe(400)
    expect(await query(input, lane)).toMatchObject({ status: 200, body: 'null' })
    expect(calls).toEqual([])
    expect(await query(input)).toMatchObject({ status: 200, body: JSON.stringify({ trades: [trade], coverage: null }) })
    expect(await query({ ...input, instrument: 'unknown' })).toMatchObject({ status: 200, body: 'null' })
    expect(await query({ ...input, instrument: 'overflow' })).toMatchObject({
      status: 413,
      body: JSON.stringify({ error: 'too_many_trades' }),
    })
    expect(calls).toEqual([input.instrument, 'unknown', 'overflow'])
  } finally {
    await service.close()
  }
})
