// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { focusThemes, prevTiers, recapSeries, recapSpans, sealedToday } from './desk-model'
import { laneStocks, themeLanes } from './theme-lanes-model'

/** 北京时间 2026-12-25 几点几分。 */
const at = (clock: string) => Date.parse(`2026-12-25T${clock}+08:00`)

describe('「盘前盘中盘后」照样例加的三格（#3124）', () => {
  it('今天看什么：列出题材所有涨停股，连板高的在前，一样高取封得早的；成交只加取到的，一只都没有就是没有', () => {
    const reasons = [
      { symbol: 'A', name: '甲', reasons: '芯片+算力', firstSealedAt: at('10:00:00'), streakLabel: '首板' },
      { symbol: 'B', name: '乙', reasons: '芯片', firstSealedAt: at('09:40:00'), streakLabel: '首板' },
      { symbol: 'C', name: '丙', reasons: '芯片', firstSealedAt: at('14:00:00'), streakLabel: '3连板' },
      { symbol: 'D', name: '丁', reasons: '芯片', firstSealedAt: at('10:30:00'), streakLabel: '首板' },
    ]
    const ladder = [
      { symbol: 'C', tier: 3, amount: 5 },
      { symbol: 'A', tier: 1, amount: 2 },
    ]
    const [chip, compute, gone] = focusThemes(
      [{ theme: '芯片', count: 4 }, { theme: '算力', count: 1 }, { theme: '白酒' }],
      reasons,
      ladder,
      8,
    )
    expect(chip).toMatchObject({ count: 4, why: '芯片', amount: 7 })
    expect(chip.stocks.map((stock) => stock.name)).toEqual(['丙', '乙', '甲', '丁'])
    expect(compute.stocks.map((stock) => stock.name)).toEqual(['甲'])
    expect(gone).toMatchObject({ count: 0, amount: null, stocks: [] })
    expect(focusThemes([{ theme: '芯片' }, { theme: '算力' }], reasons, ladder, 1)).toHaveLength(1)
  })

  it('昨天涨停的：按昨天几板分档，高的在前；档里涨得多的在前，没取到涨跌的排最后；题材认不出写行业', () => {
    const tiers = prevTiers(
      [
        { symbol: 'A', name: '甲', prevStreak: 1, changePercent: -0.02, industry: '银行' },
        { symbol: 'B', name: '乙', prevStreak: 1, changePercent: null },
        { symbol: 'C', name: '丙', prevStreak: 1, changePercent: 0.1 },
        { symbol: 'D', name: '丁', prevStreak: 4, changePercent: 0 },
      ],
      [{ symbol: 'C', reasons: '芯片+算力' }],
    )
    expect(tiers.map((tier) => [tier.boards, tier.stocks.map((stock) => stock.name).join('')])).toEqual([
      [4, '丁'],
      [1, '丙甲乙'],
    ])
    expect(tiers[1].stocks.map((stock) => stock.topic)).toEqual(['芯片', '银行', ''])
  })

  it('盘后五段：竞价就封住的单算一段，没有首封时刻的不算进哪一段', () => {
    const spans = recapSpans(
      [
        { symbol: 'A', reasons: '芯片', firstSealedAt: at('09:25:00') },
        { symbol: 'B', reasons: '芯片+算力', firstSealedAt: at('09:45:00') },
        { symbol: 'C', reasons: '芯片', firstSealedAt: at('09:50:00') },
        { symbol: 'D', reasons: '算力', firstSealedAt: at('10:30:00') },
        { symbol: 'E', reasons: '算力', firstSealedAt: at('13:30:00') },
        { symbol: 'F', reasons: '算力', firstSealedAt: at('14:50:00') },
        { symbol: 'G', reasons: '算力' },
      ],
      1,
    )
    expect(spans.map((span) => [span.key, span.count])).toEqual([
      ['auction', 1],
      ['open', 2],
      ['morning', 1],
      ['afternoon', 1],
      ['close', 1],
    ])
    expect(spans[1].themes).toEqual([{ name: '芯片', count: 2 }])
  })

  it('涨停只数一份：北交所的票原因表里没有，收盘一览的五段、题材龙头跟涨停池的只数还是一样', () => {
    const pool = [
      { symbol: '002912.XSHE', name: '中新赛克', streak: 3, firstSealedAt: at('09:25:00'), breaks: 0 },
      { symbol: '920207.BJSE', name: '众诚科技', streak: 1, firstSealedAt: at('14:06:41'), breaks: 4 },
    ]
    const reasons = [{ symbol: '002912.XSHE', name: '中新赛克', reasons: '网络安全', firstSealedAt: at('09:25:00') }]
    const spans = recapSpans(sealedToday(pool, reasons), 3)
    expect(spans.reduce((sum, span) => sum + span.count, 0)).toBe(pool.length)
    const stocks = laneStocks(reasons, pool)
    expect(stocks).toHaveLength(pool.length)
    expect(stocks.find((stock) => stock.code === '920207.BJSE')).toMatchObject({
      name: '众诚科技',
      opens: 4,
      reasons: '',
    })
    // 没给原因的不丢，归到「没有同伴的」。
    expect(
      themeLanes(stocks, [])
        .at(-1)
        ?.stocks.map((stock) => stock.name),
    ).toContain('众诚科技')
  })

  it('两张表缺一张时照原因表的来，不拿半份数当 0', () => {
    const reasons = [{ symbol: 'A', reasons: '芯片' }]
    expect(sealedToday([], reasons)).toBe(reasons)
    expect(sealedToday([{ symbol: 'A' }], [])).toEqual([])
  })

  it('每一段照钟点分，边界含头不含尾：11:30 是上午，13:00 是下午，14:30 是尾盘', () => {
    const spanOf = (clock: string) =>
      recapSpans([{ symbol: 'A', firstSealedAt: at(clock) }], 1).find((span) => span.count === 1)?.key
    expect(
      ['09:25:00', '09:30:00', '09:59:59', '10:00:00', '11:30:00', '13:00:00', '14:29:59', '14:30:00', '15:00:00'].map(
        spanOf,
      ),
    ).toEqual(['auction', 'open', 'open', 'morning', 'morning', 'afternoon', 'afternoon', 'close', 'close'])
  })

  it('近几天的小柱从早到晚，最后一根是看的那天；看往日时不带进后来的日子', () => {
    const history = [
      { date: '2026-12-26', limitUp: 99 },
      { date: '2026-12-24', limitUp: 62 },
      { date: '2026-12-23', limitUp: null },
    ]
    expect(recapSeries(history, { date: '2026-12-25', limitUp: 24 }, 'limitUp')).toEqual([null, 62, 24])
  })
})
