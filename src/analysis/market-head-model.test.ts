// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dayBreadth, marketHead } from './market-head-model'

const OPEN = Date.parse('2026-12-25T09:30:00+08:00')
/** 现在该看的那一天。 */
const latest = '2026-12-25'
const point = (symbol: string, time: number, cumAmount: number, prevCumAmount: number) => ({
  symbol,
  time: OPEN + time * 60_000,
  changePercent: 0.01 * time,
  cumAmount,
  prevCumAmount,
})

describe('报头的数', () => {
  const head = marketHead({
    latest,
    indices: [{ symbol: '000001.XSHG', last: 3500, changePercent: -0.0072 }],
    breadth: [{ rising: 700, unchanged: 60, falling: 4800, amount: 1.2e12 }],
    sentiment: [{ date: '2026-12-25', limitUp: 24, sealRate: 0.6, maxStreak: 4, emotionScore: null }],
    history: [
      { date: '2026-12-24', limitUp: 62, sealRate: 0.7, maxStreak: 3 },
      { date: '2026-12-25', limitUp: 24, sealRate: 0.6, maxStreak: 4 },
    ],
    intraday: [
      point('000001.XSHG', 2, 60, 50),
      point('000001.XSHG', 1, 30, 30),
      point('399106.XSHE', 1, 30, 30),
      point('399106.XSHE', 2, 60, 50),
      // 只有一个指数有的分钟不算进成交额。
      point('000001.XSHG', 3, 90, 60),
    ],
  })

  it('比值换成百分数，昨天的取今天之前最近的一天', () => {
    expect(head.indices[0]).toMatchObject({ last: 3500, line: [1, 2, 3] })
    expect(head.indices[0]!.change).toBeCloseTo(-0.72)
    expect(head.limitUp).toEqual({ now: 24, before: 62 })
    expect(head.sealRate.before).toBeCloseTo(70)
  })

  it('盘后报头的涨跌家数用逐日那张里这一天的，跟「今昨对比」「每日数据汇总」是同一份；那天还没算出来才用涨跌分布的', () => {
    const live = [{ rising: 704, unchanged: 50, falling: 4631 }]
    const counts = { rising: 747, unchanged: 55, falling: 4846 }
    const own = { date: '2026-12-25', ...counts }
    expect(dayBreadth([own], [{ ...live[0], amount: 9 }], '2026-12-25')).toEqual([{ ...counts, amount: 9 }])
    expect(dayBreadth([own], [], '2026-12-25')).toEqual([counts])
    for (const history of [[], [{ ...own, date: '2026-12-24' }], [{ ...own, rising: null }]])
      expect(dayBreadth(history, live, '2026-12-25')).toBe(live)
    expect(dayBreadth([own], live, undefined)).toBe(live)
  })
  it('涨跌分布没存过的那天，两市成交用那天分时的最后一个累计', () => {
    const none = { latest, indices: [], breadth: [], sentiment: [], history: [], intraday: [] }
    expect(marketHead({ ...none, turnover: [1, 1.2e12].map((cumAmount) => ({ time: OPEN, cumAmount })) }).amount).toBe(
      1.2e12,
    )
    expect(marketHead({ ...none, turnover: [] }).amount).toBeNull()
  })

  it('成交额跟昨天同一时刻比，两个指数都有的分钟才算', () => {
    expect(head.amountLine).toEqual({ today: [60, 120], before: [60, 100] })
    expect(head.amountChange).toBeCloseTo(20)
  })

  it('选了往日：分时是最近一个交易日的，不拿来画小图、也不比成交额', () => {
    const past = marketHead({
      latest,
      date: '2026-12-24',
      indices: [],
      breadth: [],
      sentiment: [{ date: '2026-12-24' }],
      history: [],
      intraday: [point('000001.XSHG', 1, 60, 50), point('399106.XSHE', 1, 60, 50)],
    })
    expect(past).toMatchObject({ amount: null, amountChange: null, amountLine: { today: [], before: [] } })
    expect(past.indices[0]!.line).toEqual([])
  })

  it('选了往日、情绪又没取到：照选的那天分，分时还是不混进来', () => {
    const rows = [point('000001.XSHG', 1, 60, 50), point('399106.XSHE', 1, 60, 50)]
    const tables = { latest, indices: [], breadth: [], sentiment: [], history: [], intraday: rows }
    expect(marketHead({ ...tables, date: '2026-12-24' }).amount).toBeNull()
    expect(marketHead({ ...tables, date: null }).amount).toBe(120)
  })

  it('当天还没有成交额：不拿前一个交易日的累计顶上，写没有', () => {
    const yesterday = Date.parse('2026-12-24T15:00:00+08:00')
    const none = { latest, indices: [], breadth: [], history: [], intraday: [] }
    const sentiment = [{ date: '2026-12-25' }]
    const turnover = [{ time: yesterday, cumAmount: 1.2e12 }]
    expect(marketHead({ ...none, sentiment, turnover }).amount).toBeNull()
    expect(marketHead({ ...none, sentiment: [], turnover, date: '2026-12-25' }).amount).toBeNull()
    // 情绪表没回来、也没选日期：按「现在该看哪一天」认，前一个交易日的不顶。
    expect(marketHead({ ...none, sentiment: [], turnover }).amount).toBeNull()
    // 刷新失败、情绪表还留着昨天的：照样按现在该看的那天认。
    expect(marketHead({ ...none, sentiment: [{ date: '2026-12-24' }], turnover }).amount).toBeNull()
    // 涨跌分布也还是昨天的：它的成交额不用。
    const stale = { ...none, sentiment, turnover, breadth: [{ amount: 1.1e12 }] }
    expect(marketHead({ ...stale, breadthAsOf: yesterday }).amount).toBeNull()
    expect(marketHead({ ...stale, breadthAsOf: OPEN }).amount).toBe(1.1e12)
    // 分时最新还是昨天收盘的：成交额和比昨天都写没有。
    const line = ['000001.XSHG', '399106.XSHE'].map((symbol) => ({ ...point(symbol, 1, 60, 60), time: yesterday }))
    expect(marketHead({ ...none, sentiment: [], intraday: line })).toMatchObject({ amount: null, amountChange: null })
    // 那一天的累计在就用它。
    const same = [{ time: Date.parse('2026-12-25T15:00:00+08:00'), cumAmount: 1.1e12 }]
    expect(marketHead({ ...none, sentiment, turnover: same }).amount).toBe(1.1e12)
  })

  it('没取到的是 null，不写 0', () => {
    const empty = marketHead({ latest, indices: [], breadth: [], sentiment: [], history: [], intraday: [] })
    expect(empty).toMatchObject({
      rising: null,
      amount: null,
      amountChange: null,
      limitUp: { now: null, before: null },
    })
    expect(empty.indices).toHaveLength(3)
  })
})
