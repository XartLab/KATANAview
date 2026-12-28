// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { parsePriorItems, PRIOR_BATCH_MAX, priorTrades } from './trade-price.ts'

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
