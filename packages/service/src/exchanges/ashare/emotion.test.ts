// SPDX-License-Identifier: AGPL-3.0-only
// 情绪曲线的金样例（emotion.vectors.json，手算）：涨跌幅限制与涨跌停价按规则表（cnLimitPercent、limitPrices）给，大面、大肉、压力高度、最新高度在 Rust 算。
// 覆盖主板 / 20cm / 北交所 / ST（规则换档前后）/ 新股 / 停牌缺值 / 恰在阈值上 / 没有大面时压力高度为 0 / 昨日连板不知道。
import { readFileSync } from 'node:fs'
import { ashareEmotionDay, hasNativeEngine, type AshareEmotionBar } from '@katanaview/data-engine'
import { limitPrices, type Board } from '@katanaview/market/rules'
import { describe, expect, it } from 'vite-plus/test'
import { cnLimitPercent } from './day-bars-calc.ts'

type Raw = {
  symbol: string
  name: string
  board: Board | null
  st: boolean
  newListing: boolean
  prevClose: number | null
  high: number | null
  low: number | null
  close: number | null
  prevStreak: number | null
}
type Case = {
  name: string
  options: { date: string; bigLossRatio?: number; bigGainRatio?: number }
  rows: Raw[]
  expected: {
    latestHeight: number | null
    bigLoss: number
    bigGain: number
    pressureHeight: number | null
    members: Record<string, unknown>[]
  }
}
const vectors = JSON.parse(readFileSync(new URL('./emotion.vectors.json', import.meta.url), 'utf8')) as Case[]

const barsOf = (rows: readonly Raw[], date: string): AshareEmotionBar[] =>
  rows.flatMap((row) => {
    if (row.board === null) return []
    const percent = row.newListing ? null : cnLimitPercent(row.board, row.st, date)
    const limits =
      percent !== null && row.prevClose ? limitPrices({ priceLimitPercent: percent }, row.prevClose, 0.01) : null
    return [
      {
        symbol: row.symbol,
        name: row.name,
        board: row.board,
        limitPercent: limits ? percent : null,
        limitUp: limits?.up ?? 0,
        limitDown: limits?.down ?? 0,
        prevClose: row.prevClose,
        high: row.high,
        low: row.low,
        close: row.close,
        prevStreak: row.prevStreak,
      },
    ]
  })

describe('涨跌幅限制照规则表', () => {
  it('主板 10、创业板与科创板 20、北交所 30，主板 ST 2026-07-06 起由 5 改 10', () => {
    expect(cnLimitPercent('main', false, '2026-11-20')).toBe(10)
    expect(cnLimitPercent('chinext', false, '2026-11-20')).toBe(20)
    expect(cnLimitPercent('star', true, '2026-11-20')).toBe(20)
    expect(cnLimitPercent('bse', false, '2026-11-20')).toBe(30)
    expect(cnLimitPercent('main', true, '2026-06-01')).toBe(5)
    expect(cnLimitPercent('main', true, '2026-07-06')).toBe(10)
  })
})

describe.skipIf(!hasNativeEngine())('情绪曲线：大面、大肉、压力高度、最新高度（原生模块）', () => {
  it.each(vectors.map((item) => [item.name, item] as const))('%s', (_, { rows, options, expected }) => {
    const result = ashareEmotionDay(barsOf(rows, options.date), options.bigLossRatio, options.bigGainRatio)
    expect({
      latestHeight: result.latestHeight,
      bigLoss: result.bigLoss,
      bigGain: result.bigGain,
      pressureHeight: result.pressureHeight,
    }).toEqual({
      latestHeight: expected.latestHeight,
      bigLoss: expected.bigLoss,
      bigGain: expected.bigGain,
      pressureHeight: expected.pressureHeight,
    })
    expect(result.members.map((member) => member.symbol)).toEqual(expected.members.map((member) => member.symbol))
    result.members.forEach((member, at) => expect(member).toMatchObject(expected.members[at]!))
  })

  it('家数等于清单里对应标记的只数', () => {
    const result = ashareEmotionDay(barsOf(vectors[0]!.rows, '2026-11-20'))
    expect(result.members.filter((member) => member.bigLoss)).toHaveLength(result.bigLoss)
    expect(result.members.filter((member) => member.bigGain)).toHaveLength(result.bigGain)
  })
})
