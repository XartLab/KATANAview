// SPDX-License-Identifier: AGPL-3.0-only
// 模拟全市场品种目录启动分段让出并缓存静态拼音结果（#3474）。
import { describe, expect, it, vi } from 'vite-plus/test'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { AshareUniverse } from './sim-ashare-universe.ts'
import { simAdapter } from './sim-source.ts'

let turns = 0
const pinyinTurns: number[] = []

function spin(ms: number) {
  const until = performance.now() + ms
  while (performance.now() < until);
}

vi.mock('../pinyin.ts', async (original) => {
  const real = await original<typeof import('../pinyin.ts')>()
  return {
    ...real,
    withPinyin: (...args: Parameters<typeof real.withPinyin>) => {
      spin(0.5)
      pinyinTurns.push(turns)
      return real.withPinyin(...args)
    },
  }
})

describe('模拟全市场目录分段让出（#3474）', () => {
  it('首次构造拼音中途让出事件循环，后续调用复用已算好的品种表', async () => {
    let running = true
    const pump = () => {
      turns++
      if (running) setImmediate(pump)
    }
    setImmediate(pump)
    const own: Instrument[] = Array.from({ length: 620 }, (_, i) => {
      const code = String(600000 + i)
      return {
        ref: `${code}.XSHG`,
        code,
        symbol: code,
        venue: 'XSHG',
        category: 'stocks',
        product: 'spot',
        base: code,
        quote: 'CNY',
        precision: 2,
        tickSize: 0.01,
        name: '模拟股',
        board: 'main',
      }
    })
    const quotes = new Map<string, Quote24h>(
      own.map((item) => [item.ref, { last: 10, changePercent: 0, quoteVolume: 1e6 }]),
    )
    const universe = {
      instruments: () => own,
      has: (ref: string) => quotes.has(ref),
      quote: () => null,
      dayQuotes: () => quotes,
      feed: () => ({ getBars: async () => [], subscribeBars: () => () => {} }),
    } as unknown as AshareUniverse
    const clock: ServiceClock = { now: () => Date.UTC(2026, 9, 8, 2), every: () => () => {} }
    try {
      const source = simAdapter({ universe }).open(clock)
      if (!source.directory) throw new Error('expected directory method on sim source')
      const first = await source.directory()
      expect(first.instruments.length).toBeGreaterThanOrEqual(620)
      expect(new Set(pinyinTurns).size).toBeGreaterThanOrEqual(3)
      const countAfterFirst = pinyinTurns.length
      const second = await source.directory()
      expect(second.instruments).toHaveLength(first.instruments.length)
      expect(pinyinTurns).toHaveLength(countAfterFirst)
    } finally {
      running = false
    }
  })
})
