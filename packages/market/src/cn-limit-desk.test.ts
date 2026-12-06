// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  charsOf,
  clipText,
  dayProfile,
  deskAxisPosition,
  firstTheme,
  limitDeskStocks,
  limitThemeCards,
  limitWaterfall,
  matchesDesk,
  median,
  OTHER_THEME,
  projectTurnover,
  sumByClock,
  themeColors,
  turnoverProjectionRows,
  type ThemeSort,
} from './cn-limit-desk'
import type { DatasetRow } from './wire/dataset'
import vectors from './cn-limit-desk.vectors.json'

// 金样例 cn-limit-desk.vectors.json 由独立的 Python 脚本照 #2739 实现决定另写一遍口径算出（不调这里的实现），这里逐项对上。
// 输入故意放进最坏情况：超长原因（截 40 字）、带空格的「+」、空原因（归其他）、缺首封（时点未提供）、末封早于首封、*ST、连板只在同花顺写法里有、
// 炸板池里有原因的与没原因的、第 6 个节奏日（不用）、没收盘的节奏日（不用）、当天本身混进历史（PIT 不用）、节奏日缺两分钟（沿用前一分钟）。

const input = vectors.input as unknown as {
  limitUp: DatasetRow[]
  broken: DatasetRow[]
  reasons: DatasetRow[]
  prevLimitUp: DatasetRow[]
}
const stocks = limitDeskStocks(input)

describe('题材归类', () => {
  it('取涨停原因按「+」拆开的第一段，空的归其他', () => {
    expect(firstTheme(' 人形机器人 + 传感器')).toBe('人形机器人')
    expect(firstTheme('+ +算力')).toBe('算力')
    expect(firstTheme('')).toBe(OTHER_THEME)
    expect(firstTheme(null)).toBe(OTHER_THEME)
  })

  it('连板：涨停池 → 同花顺写法 → 昨日涨停 + 1；炸板的按昨日涨停 + 1', () => {
    const streak = new Map(stocks.map((stock) => [stock.symbol, stock.streak]))
    expect(streak.get('000005.XSHE')).toBe(2)
    expect(streak.get('300011.XSHE')).toBe(2)
    expect(streak.get('300009.XSHE')).toBe(1)
  })
})

describe('题材卡', () => {
  for (const sort of ['count', 'streak', 'time'] as ThemeSort[])
    it(`排序 ${sort} 与金样例一致（家数、最高板、首板、炸板、催化、成员次序）`, () => {
      const cards = limitThemeCards(stocks, sort).map((card) => ({
        theme: card.theme,
        count: card.count,
        highest: card.highest,
        firstBoards: card.firstBoards,
        brokenCount: card.brokenCount,
        catalyst: card.catalyst?.text ?? null,
        catalystFull: card.catalyst?.full ?? null,
        firstSealedAt: card.firstSealedAt,
        members: card.members.map((member) => member.symbol),
      }))
      expect(cards).toEqual((vectors.themes as Record<string, unknown>)[sort])
    })

  it('同题材同色：默认排序的前几个题材各占一色，其他不占', () => {
    expect(Object.fromEntries(themeColors(stocks))).toEqual(vectors.colors)
  })

  it('催化截到 40 个字（含「…」，表情不拆半）', () => {
    expect(charsOf(clipText('一'.repeat(41))).length).toBe(40)
    expect(charsOf(clipText('👨‍👩‍👧'.repeat(41))).length).toBe(40)
    expect(clipText('一'.repeat(40))).toBe('一'.repeat(40))
  })
})

describe('搜索', () => {
  it('名称、代码、题材、原因都能搜到，不分大小写', () => {
    const hit = (query: string) => stocks.filter((stock) => matchesDesk(stock, query)).map((stock) => stock.symbol)
    expect(hit('液冷')).toEqual(['300003.XSHE'])
    expect(hit('600002')).toEqual(['600002.XSHG'])
    expect(hit('st戊')).toEqual(['000005.XSHE'])
    expect(hit('算力').sort()).toEqual(['300003.XSHE', '300011.XSHE', '600007.XSHG'])
    expect(hit('  ').length).toBe(stocks.length)
  })
})

describe('涨停瀑布图', () => {
  for (const vector of vectors.waterfall)
    it(`分段与金样例一致（asOf ${vector.asOf ?? '收盘'}）`, () => {
      const { bars, untimed } = limitWaterfall(stocks, vector.asOf)
      expect({
        bars: bars.map((bar) => ({
          symbol: bar.stock.symbol,
          open: bar.open,
          segments: bar.segments.map((segment) => [segment.from, segment.to, segment.kind]),
        })),
        untimed: untimed.map((stock) => stock.symbol),
      }).toEqual({ bars: vector.bars, untimed: vector.untimed })
    })

  it('横轴 09:25 起、午休折叠', () => {
    for (const point of vectors.axis) expect(deskAxisPosition(point.time)).toBeCloseTo(point.position, 9)
  })
})

describe('两市预测成交', () => {
  const projection = vectors.projection
  it('每分钟的典型完成比例与预测和金样例一致；只用严格早于当天、已收盘的最近 5 天', () => {
    const rows = turnoverProjectionRows(projection.today, projection.history)
    const byClock = new Map(rows.map((row) => [row.clock, row]))
    for (const want of projection.rows) {
      const got = byClock.get(want.clock)!
      expect(got.status).toBe(want.status)
      expect(got.ratio as number).toBeCloseTo(want.ratio, 12)
      if (want.projected === null) expect(got.projected).toBeNull()
      else expect((got.projected as number) / want.projected).toBeCloseTo(1, 12)
      expect(got.profileDays).toBe(projection.profileDays)
      expect(got.prevTotal).toBe(projection.prevTotal)
    }
  })

  it('节奏少于 3 天不估', () => {
    const { profiles, minuteIndex, cumNow, status } = projection.fewDays
    expect(projectTurnover(cumNow, minuteIndex, profiles)).toMatchObject({ projected: null, status })
  })

  it('中位数偶数个取中间两个的平均', () => {
    expect(median(projection.even.values)).toBe(projection.even.median)
  })

  it('没收盘的一天不当节奏；缺的分钟沿用前一分钟', () => {
    expect(dayProfile([{ clock: '09:30', cum: 1 }])).toBeNull()
    const profile = dayProfile([
      { clock: '09:31', cum: 10 },
      { clock: '15:00', cum: 100 },
    ])!
    expect(profile[0]).toBe(0)
    expect(profile[1]).toBe(0.1)
    expect(profile[100]).toBe(0.1)
    expect(profile.at(-1)).toBe(1)
  })

  it('两市按分钟相加，只留两边都有的分钟', () => {
    expect(
      sumByClock(
        [
          { clock: '09:30', cum: 1 },
          { clock: '09:31', cum: 2 },
        ],
        [{ clock: '09:31', cum: 5 }],
      ),
    ).toEqual([{ clock: '09:31', cum: 7 }])
  })
})
