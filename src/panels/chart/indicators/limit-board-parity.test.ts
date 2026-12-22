// SPDX-License-Identifier: AGPL-3.0-only
import { limitDays, type Bar } from '@katanaview/chart'
import { limitStreaks } from '@katanaview/market/cn-limit-streak'
import type { Instrument } from '@katanaview/market/instruments'
import { limitPrices } from '@katanaview/market/rules'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { studyMarket } from './study-market'

// 对拍：图表包的判定（limitDays）与市场包的规则表、limitPrices、limitStreaks，在 TSP 金样例上逐根相等。

// 金样例是图表包的测试数据（包内文件，应用不从包里 import），这里按文件读。
const golden = JSON.parse(
  readFileSync(
    new URL('../../../../packages/chart/src/studies/fixtures/tsp-limit-signals.json', import.meta.url),
    'utf8',
  ),
) as { cases: Case[] }

type Case = {
  name: string
  instrument: { venue: string; symbol: string; board: string; name: string; listedOn: string; flags?: string[] }
  bars: { date: string; open: number; high: number; low: number; close: number }[]
  expected: { date: string; percent: number | null; ups: number; downs: number }[]
}

function instrumentOf(sample: Case): Instrument {
  const { venue, symbol, board, name, listedOn } = sample.instrument
  const flags = sample.instrument.flags as Instrument['flags']
  return {
    ref: `${symbol}.${venue}`,
    code: symbol,
    symbol,
    venue,
    category: 'stocks',
    product: 'spot',
    base: symbol,
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    name,
    listedOn,
    board: board as Instrument['board'],
    ...(flags ? { flags } : {}),
  }
}

const barsOf = (sample: Case): Bar[] =>
  sample.bars.map((row) => ({
    time: Date.parse(`${row.date}T00:00:00Z`),
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volume: 0,
  }))

describe('涨跌停标记：应用的规则表 + 图表包的判定 对 市场包与 TSP', () => {
  for (const sample of golden.cases)
    it(sample.name, () => {
      // 取规则的时刻取最后一根那天：沿革跟「现在」无关，换哪天都一样。
      const market = studyMarket(instrumentOf(sample), Date.parse(`${sample.bars.at(-1)!.date}T12:00:00+08:00`))!
      const bars = barsOf(sample)
      const days = limitDays(bars, market)
      const percents = days.map((day, index) => (index === 0 ? sample.expected[0].percent : day.percent))
      // 1. 第一根没有前收，图表那根的 percent 是 null，只比后面的。
      expect(percents).toEqual(sample.expected.map((row) => row.percent))
      // 2. 连板数：图表 = 市场包 limitStreaks = TSP。
      const streaks = limitStreaks(
        bars.map((bar) => bar.close),
        percents,
        market.tickSize!,
      )
      expect(days.map((day) => day.ups)).toEqual(streaks.up)
      expect(days.map((day) => day.downs)).toEqual(streaks.down)
      expect(streaks.up).toEqual(sample.expected.map((row) => row.ups))
      expect(streaks.down).toEqual(sample.expected.map((row) => row.downs))
      // 涨跌停价：图表 = 市场包 limitPrices。
      days.forEach((day, index) => {
        const prices =
          index > 0 && percents[index] !== null
            ? limitPrices({ priceLimitPercent: percents[index] }, bars[index - 1].close, market.tickSize!)
            : null
        expect({ up: day.up, down: day.down }, sample.expected[index].date).toEqual(prices ?? { up: null, down: null })
      })
    })
})
